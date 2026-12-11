// Copyright 2026 Tristan Isham. All rights reserved.

package main

import (
	"context"
	"os"
	"os/signal"
	"sync"

	"charm.land/log/v2"
	_ "github.com/joho/godotenv/autoload"
)

func main() {
	ctx := context.Background()
	ctx, cancel := signal.NotifyContext(ctx, os.Interrupt, os.Kill)
	defer cancel()

	missingEnv := false

	// This just lets you use special debug logging.
	if os.Getenv("RTA_DEBUG") != "" {
		log.SetLevel(log.DebugLevel)
	}

	if os.Getenv("RTA_VEHICLE_POS") == "" {
		missingEnv = true
		log.Error(ErrMissingEnv, "want", "RTA_VEHICLE_POS")
	}

	if os.Getenv("RTA_TRIP_UPDATES") == "" {
		missingEnv = true
		log.Error(ErrMissingEnv, "want", "RTA_TRIP_UPDATES")
	}

	if os.Getenv("RTA_TRIP_MODS") == "" {
		missingEnv = true
		log.Error(ErrMissingEnv, "want", "RTA_TRIP_MODS")
	}

	if os.Getenv("RTA_ALERTS") == "" {
		missingEnv = true
		log.Error(ErrMissingEnv, "want", "RTA_ALERTS")
	}

	if missingEnv {
		log.Fatal("required ENV not set")
	}

	

	var wg sync.WaitGroup
	urls := []string{
		os.Getenv("RTA_VEHICLE_POS"),
		os.Getenv("RTA_TRIP_UPDATES"),
		os.Getenv("RTA_TRIP_MODS"),
		os.Getenv("RTA_ALERTS"),
	}

	for _, v := range urls {
		// https://appliedgo.net/spotlight/go-1.25-waitgroup-go/ this is a cool little QOL upgrade
		wg.Go(func ()  {
			if err := downloadAndKeep(ctx, v); err != nil {
				log.Error(err)
			}
		})
	}

	wg.Wait()

}
