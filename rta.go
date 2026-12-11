package main

import (
	"context"
	"fmt"
	"net/http"
	"time"

	"charm.land/log/v2"
)

func downloadAndKeep(ctx context.Context, url string) {
	ctx, cancel := context.WithCancelCause(ctx)
	defer cancel(nil)

	for {
		select {
		case <-time.Tick(time.Second * 15):
			log.Debug("tick")
			if err := download(url); err != nil {
				log.Error(ctx.Err(), "url", url)
			}
		case <-ctx.Done():
			log.Info("shutting down service", "url", url, "err", ctx.Err())
			cancel(fmt.Errorf("shutting down service: %w", ctx.Err()))
		}
	}
}

func download(url string) error {
	resp, err := http.Get(url)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	log.Debug("HTTP RESP", "status", resp.StatusCode, "content-length", resp.ContentLength)

	if resp.StatusCode != http.StatusOK {
		log.Warn("non 200 response", "want", 200, "have", resp.StatusCode)
		return fmt.Errorf("%w: %w wanted=200, recieved=%d", err, resp.StatusCode)
	}

	

	return nil
}

// func keep()
