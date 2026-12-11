package main

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/MobilityData/gtfs-realtime-bindings/golang/gtfs"
	"google.golang.org/protobuf/encoding/protowire"
	"google.golang.org/protobuf/proto"
)

func testFeed() *gtfs.FeedMessage {
	return &gtfs.FeedMessage{
		Header: &gtfs.FeedHeader{GtfsRealtimeVersion: proto.String("2.0"), Timestamp: proto.Uint64(100)},
		Entity: []*gtfs.FeedEntity{
			{Id: proto.String("vehicle"), Vehicle: &gtfs.VehiclePosition{
				Timestamp: proto.Uint64(98),
				Position:  &gtfs.Position{Latitude: proto.Float32(41.5), Longitude: proto.Float32(-81.7)},
			}},
			{Id: proto.String("trip"), TripUpdate: &gtfs.TripUpdate{
				Trip: &gtfs.TripDescriptor{TripId: proto.String("trip")}, Timestamp: proto.Uint64(97),
				StopTimeUpdate: []*gtfs.TripUpdate_StopTimeUpdate{
					{Arrival: &gtfs.TripUpdate_StopTimeEvent{Time: proto.Int64(180)}},
				},
			}},
			{Id: proto.String("alert"), Alert: &gtfs.Alert{
				ActivePeriod: []*gtfs.TimeRange{{Start: proto.Uint64(80), End: proto.Uint64(200)}},
			}},
			{Id: proto.String("mod"), TripModifications: &gtfs.TripModifications{
				Modifications: []*gtfs.TripModifications_Modification{{LastModifiedTime: proto.Uint64(90)}},
			}},
		},
	}
}

func testMarshal(t *testing.T, feed *gtfs.FeedMessage) []byte {
	t.Helper()
	data, err := proto.Marshal(feed)
	if err != nil {
		t.Fatal(err)
	}
	return data
}

func TestSameFeedContent(t *testing.T) {
	for _, tc := range []struct {
		name string
		edit func(*gtfs.FeedMessage)
		want bool
	}{
		{"identical", func(_ *gtfs.FeedMessage) {}, true},
		{"header timestamp", func(f *gtfs.FeedMessage) { f.Header.Timestamp = proto.Uint64(101) }, true},
		{"missing header timestamp", func(f *gtfs.FeedMessage) { f.Header.Timestamp = nil }, true},
		{"feed version", func(f *gtfs.FeedMessage) { f.Header.GtfsRealtimeVersion = proto.String("2.1") }, false},
		{"vehicle observation time", func(f *gtfs.FeedMessage) { f.Entity[0].Vehicle.Timestamp = proto.Uint64(99) }, false},
		{"vehicle location", func(f *gtfs.FeedMessage) { f.Entity[0].Vehicle.Position.Latitude = proto.Float32(41.6) }, false},
		{"trip report time", func(f *gtfs.FeedMessage) { f.Entity[1].TripUpdate.Timestamp = proto.Uint64(99) }, false},
		{"predicted arrival", func(f *gtfs.FeedMessage) { f.Entity[1].TripUpdate.StopTimeUpdate[0].Arrival.Time = proto.Int64(182) }, false},
		{"alert window", func(f *gtfs.FeedMessage) { f.Entity[2].Alert.ActivePeriod[0].End = proto.Uint64(201) }, false},
		{"modification time", func(f *gtfs.FeedMessage) {
			f.Entity[3].TripModifications.Modifications[0].LastModifiedTime = proto.Uint64(91)
		}, false},
		{"unknown extension", func(f *gtfs.FeedMessage) {
			field := protowire.AppendTag(nil, 9000, protowire.VarintType)
			f.Entity[2].Alert.ProtoReflect().SetUnknown(protowire.AppendVarint(field, 1))
		}, false},
		{"entity removed", func(f *gtfs.FeedMessage) { f.Entity = f.Entity[:3] }, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			a, b := testFeed(), testFeed()
			tc.edit(b)
			got, err := sameFeedContent(testMarshal(t, a), testMarshal(t, b))
			if err != nil || got != tc.want {
				t.Fatalf("equal = %t, error = %v; want %t", got, err, tc.want)
			}
		})
	}
}

func TestCompareDownloads(t *testing.T) {
	for _, tc := range []struct {
		name            string
		data            func(*testing.T) []byte
		remove, wantErr bool
	}{
		{"header only", func(t *testing.T) []byte {
			f := testFeed()
			f.Header.Timestamp = proto.Uint64(300)
			return testMarshal(t, f)
		}, true, false},
		{"malformed", func(t *testing.T) []byte { return []byte{0xff} }, false, true},
		{"missing required header", func(t *testing.T) []byte { return nil }, false, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			dir := t.TempDir()
			a, b := filepath.Join(dir, "100-feed.pb"), filepath.Join(dir, "115-feed.pb")
			if err := os.WriteFile(a, testMarshal(t, testFeed()), 0600); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(b, tc.data(t), 0600); err != nil {
				t.Fatal(err)
			}
			err, removed := compareDownloads(a, b)
			if removed != tc.remove || (err != nil) != tc.wantErr {
				t.Fatalf("compareDownloads = %v, %t", err, removed)
			}
			if _, err := os.Stat(a); err != nil {
				t.Fatalf("older snapshot not retained: %v", err)
			}
			_, err = os.Stat(b)
			if (tc.remove && !os.IsNotExist(err)) || (!tc.remove && err != nil) {
				t.Fatalf("newer snapshot removal = %t, stat = %v", tc.remove, err)
			}
		})
	}
}
