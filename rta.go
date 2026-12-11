// Copyright 2026 Tristan Isham. All rights reserved.

package main

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"charm.land/log/v2"
	"github.com/MobilityData/gtfs-realtime-bindings/golang/gtfs"
	"google.golang.org/protobuf/proto"
)

type compare struct {
	a, b string
}

// downloadAndKeep continuously downloads the url and stores it in env('DOWNLOAD_FOLDER').
// It deletes the newer file when the paired downloads have equal GTFS-Realtime content apart from the feed header timestamp.

func downloadAndKeep(ctx context.Context, url string) error {
	ctx, cancel := context.WithCancelCause(ctx)
	log.Infof("Starting %s", extractName(url))
	tickCounter := 1

	c := compare{}
	compareChan := make(chan compare)

	go func() {
		for c := range compareChan {
			if err, _ := compareDownloads(c.a, c.b); err != nil {
				log.Debug(err)
			}
		}
	}()

	downloadTick := 15
	if tick := os.Getenv("DOWNLOAD_TICK"); tick != "" {
		tickInt, err := strconv.ParseInt(tick, 10, 0)
		if err != nil {
			log.Error("could not parse env('DOWNLOAD_TICK')", "wanted", "a number like 15", "got", tick)
		} else {
			downloadTick = int(tickInt)
		}
	}

	for {
		select {
		// I guess this just waits for the first 15s before cooking
		case <-time.Tick(time.Second * time.Duration(downloadTick)):
			log.Debug("tick", "count", tickCounter)
			if yay, err := download(ctx, url); err != nil {
				log.Error(err, "url", url)
			} else {
				if c.a == "" {
					c.a = yay
				} else if c.b == "" {
					c.b = yay

					// send that shit out
					compareChan <- c
					c.a = ""
					c.b = ""
				}
			}
			tickCounter++
		case <-ctx.Done():
			errMsg := fmt.Errorf("shutting down service: %w", ctx.Err())
			log.Info("shutting down service", "url", url, "err", ctx.Err())
			cancel(errMsg)
			return errMsg
		}
	}

}

func download(ctx context.Context, path string) (string, error) {
	ctx, cancel := context.WithCancelCause(ctx)
	defer cancel(nil)

	start := time.Now()

	pathName := extractName(path)

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, path, nil)
	if err != nil {
		cancel(fmt.Errorf("could not craft request: %w", err))
		return "", context.Cause(ctx)
	}

	client := http.Client{
		Timeout: 15 * time.Second,
	}

	resp, err := client.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	log.Debug("HTTP RESP", "status", resp.StatusCode, "content-length", resp.ContentLength)

	if resp.StatusCode != http.StatusOK {
		log.Warn("non 200 response", "want", 200, "have", resp.StatusCode)
		cancel(fmt.Errorf("%w: wanted=200, received=%d", ErrBadResponse, resp.StatusCode))
		return "", context.Cause(ctx)
	}

	downloadName := fmt.Sprintf("%d-%s.pb", time.Now().Unix(), pathName)
	var outFile *os.File

	if d := os.Getenv("DOWNLOAD_FOLDER"); d == "" {
		outFile, err = os.CreateTemp("", downloadName)
		if err != nil {
			log.Error("unable to create temp file", "err", err)
			cancel(fmt.Errorf("unable to create temp file: %w", err))
			return "", context.Cause(ctx)
		}
	} else {
		folderName := strings.TrimSuffix(downloadName, filepath.Ext(downloadName))
		outFilePath := filepath.Join(d, folderName, downloadName)
		os.MkdirAll(filepath.Dir(outFilePath), 0755)
		outFile, err = os.Create(outFilePath)
		if err != nil {
			log.Error("unable to create file", "err", err)
			cancel(fmt.Errorf("unable to create file: %w", err))
			return "", context.Cause(ctx)
		}
	}

	defer outFile.Close()

	n, err := io.Copy(outFile, resp.Body)
	if err != nil {
		cancel(fmt.Errorf("failed to write %s", outFile.Name()))
		return "", context.Cause(ctx)
	}
	elapsedMs := float64(time.Since(start)) / float64(time.Millisecond)
	log.Infof("wrote %db to %q in %.2fms (including http)", n, outFile.Name(), elapsedMs)

	return outFile.Name(), nil
}

func extractName(path string) string {
	u, err := url.Parse(path)
	var pathName string
	if err != nil {
		_, after, found := strings.CutLast(path, "/")
		if !found {
			log.Error("could not parse url. Missing path", "url", path)
		}

		before, _, found := strings.CutLast(after, "?")
		if !found {
			log.Info("could not parse url. Missing path", "url", path)

		}

		pathName = before
	} else {
		pathName = filepath.Base(u.Path)
	}

	return pathName
}

func compareDownloads(a, b string) (error, bool) {
	aTime, err := downloadTimestamp(a)
	if err != nil {
		return err, false
	}
	bTime, err := downloadTimestamp(b)
	if err != nil {
		return err, false
	}
	if aTime.Equal(bTime) {
		return nil, false
	}
	if aTime.After(bTime) {
		a, b = b, a
	}

	older, err := os.ReadFile(a)
	if err != nil {
		return err, false
	}
	newer, err := os.ReadFile(b)
	if err != nil {
		return err, false
	}
	same, err := sameFeedContent(older, newer)
	if err != nil {
		return err, false
	}
	if !same {
		return nil, false
	}
	if err := os.Remove(b); err != nil {
		return err, false
	}
	return nil, true
}

// sameFeedContent ignores only the feed generation timestamp.
// Vehicle and trip report times, operational timestamps, and unknown fields remain comparable.
func sameFeedContent(older, newer []byte) (bool, error) {
	a, err := decodeComparableFeed(older)
	if err != nil {
		return false, fmt.Errorf("decode older GTFS-Realtime snapshot: %w", err)
	}
	b, err := decodeComparableFeed(newer)
	if err != nil {
		return false, fmt.Errorf("decode newer GTFS-Realtime snapshot: %w", err)
	}
	return proto.Equal(a, b), nil
}

func decodeComparableFeed(data []byte) (*gtfs.FeedMessage, error) {
	feed := new(gtfs.FeedMessage)
	if err := proto.Unmarshal(data, feed); err != nil {
		return nil, err
	}
	feed.Header.Timestamp = nil
	return feed, nil
}

func downloadTimestamp(path string) (time.Time, error) {
	stamp, _, _ := strings.Cut(filepath.Base(path), "-")
	seconds, err := strconv.ParseInt(stamp, 10, 64)
	if err != nil {
		return time.Time{}, fmt.Errorf("parse timestamp from %q: %w", path, err)
	}
	return time.Unix(seconds, 0), nil
}
