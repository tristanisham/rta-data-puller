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
	"strings"
	"time"

	"charm.land/log/v2"
)

func downloadAndKeep(ctx context.Context, url string) error {
	ctx, cancel := context.WithCancelCause(ctx)
	log.Infof("Starting %s", extractName(url))
	tickCounter := 1
	for {
		select {
			// I guess this just waits for the first 15s before cooking
		case <-time.Tick(time.Second * 15):
			log.Debug("tick", "count", tickCounter)
			if err := download(ctx, url); err != nil {
				log.Error(err, "url", url)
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

func download(ctx context.Context, path string) error {
	ctx, cancel := context.WithCancelCause(ctx)
	defer cancel(nil)

	start := time.Now()
	
	pathName := extractName(path)

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, path, nil)
	if err != nil {
		cancel(fmt.Errorf("could not craft request: %w", err))
		return context.Cause(ctx)
	}

	client := http.Client{
		Timeout: 15 * time.Second,
	}

	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	log.Debug("HTTP RESP", "status", resp.StatusCode, "content-length", resp.ContentLength)

	if resp.StatusCode != http.StatusOK {
		log.Warn("non 200 response", "want", 200, "have", resp.StatusCode)
		cancel(fmt.Errorf("%w: wanted=200, received=%d", ErrBadResponse, resp.StatusCode))
		return context.Cause(ctx)
	}

	downloadName := fmt.Sprintf("%d-%s.pb", time.Now().Unix(), pathName)
	var outFile *os.File

	if d := os.Getenv("DOWNLOAD_FOLDER"); d == "" {
		outFile, err = os.CreateTemp("", downloadName)
		if err != nil {
			log.Error("unable to create temp file", "err", err)
			cancel(fmt.Errorf("unable to create temp file: %w", err))
			return context.Cause(ctx)
		}
	} else {
		folderName := strings.TrimSuffix(downloadName, filepath.Ext(downloadName))
		outFilePath := filepath.Join(d, folderName, downloadName)
		os.MkdirAll(filepath.Dir(outFilePath), 0755)
		outFile, err = os.Create(outFilePath)
		if err != nil {
			log.Error("unable to create file", "err", err)
			cancel(fmt.Errorf("unable to create file: %w", err))
			return context.Cause(ctx)
		}
	}

	defer outFile.Close()

	n, err := io.Copy(outFile, resp.Body)
	if err != nil {
		cancel(fmt.Errorf("failed to write %s", outFile.Name()))
		return context.Cause(ctx)
	}
	elapsedMs := float64(time.Since(start)) / float64(time.Millisecond)
	log.Infof("wrote %db to %q in %.2fms (including http)", n, outFile.Name(), elapsedMs)

	return nil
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
