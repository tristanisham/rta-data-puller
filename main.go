// Copyright 2026 Tristan Isham. All rights reserved.

package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/signal"
	"runtime"
	"sync"

	"charm.land/log/v2"
	_ "github.com/joho/godotenv/autoload"
	"github.com/urfave/cli/v3"
)

const VERSION = "0.0.1"
var VerCopy = fmt.Sprintf("rta-data-puller v%s (%s/%s)", VERSION, runtime.GOOS, runtime.GOARCH)

var app = &cli.Command{
	Name:  "rta-data-puller",
	Usage: "Pull and clean data from Cleveland's RTA API",
	Version: VerCopy,
	EnableShellCompletion: true,
	Before: func(ctx context.Context, _ *cli.Command) (context.Context, error) {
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
			return ctx, errors.New("required ENV not set")
		}
		return ctx, nil
	},
	Action: func(ctx context.Context, _ *cli.Command) error {
		var wg sync.WaitGroup
		urls := []string{
			os.Getenv("RTA_VEHICLE_POS"),
			os.Getenv("RTA_TRIP_UPDATES"),
			os.Getenv("RTA_TRIP_MODS"),
			os.Getenv("RTA_ALERTS"),
		}

		for _, v := range urls {
			// https://appliedgo.net/spotlight/go-1.25-waitgroup-go/ this is a cool little QOL upgrade
			wg.Go(func() {
				if err := downloadAndKeep(ctx, v); err != nil {
					log.Error(err)
				}
			})
		}

		wg.Wait()
		return nil
	},
}

func main() {
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, os.Kill)
	defer cancel()

	if err := app.Run(ctx, os.Args); err != nil {
		log.Fatal(err)
	}
}
