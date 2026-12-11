// Copyright 2026 Tristan Isham. All rights reserved.

package main

import "errors"

var (
	ErrMissingEnv = errors.New("missing ENV")
	ErrBadResponse = errors.New("bad response")
)
