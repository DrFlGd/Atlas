#!/usr/bin/env python3
"""A stand-in for yt-dlp in the shell's tests: it never makes a request.

It answers what the app asks yt-dlp, from made-up videos of a made-up site
(clips.example), in yt-dlp's own shapes:

  --version                               a made-up version
  --dump-single-json <address>            one video in full, or a playlist's flat list
  <address> with -P <folder> -o video.%(ext)s
                                          writes video.mp4 (a few made-up bytes),
                                          video.info.json, video.jpg with
                                          --write-thumbnail, video.<language>.vtt
                                          for each language of --sub-langs with
                                          --write-subs (the maker's own: en; the
                                          others only with --write-auto-subs, as
                                          the site's automatic ones), and progress
                                          lines in the --progress-template shape

https://clips.example/watch/bot asks whether the reader is a person, and
https://clips.example/watch/members is for members only. With
--max-filesize below the made-up video's size it says so and keeps nothing.
FAKE_YT_DLP_LOG, when set, gets each call's arguments as one JSON line.
"""
import json
import os
import sys

args = sys.argv[1:]
if os.environ.get("FAKE_YT_DLP_LOG"):
    with open(os.environ["FAKE_YT_DLP_LOG"], "a", encoding="utf-8") as log:
        log.write(json.dumps(args) + "\n")

if args == ["--version"]:
    print("2026.11.30-fake")
    sys.exit(0)


def option(name):
    return args[args.index(name) + 1] if name in args and args.index(name) + 1 < len(args) else None


address = args[-1] if args else ""
VIDEO = b"\x00\x00\x00\x18ftypmp42" + b"made-up video bytes " * 50


def video(vid, flat=False):
    info = {
        "id": vid,
        "title": f"Made-up clip {vid}",
        "duration": 754,
        "webpage_url": f"https://clips.example/watch/{vid}",
        "_type": "url" if flat else "video",
    }
    if not flat:
        info.update({
            "uploader": "Made-up Maker",
            "uploader_url": "https://clips.example/maker",
            "upload_date": "20261101",
            "description": "A made-up clip.\nMore at https://clips.example/more",
            "chapters": [
                {"title": "Start", "start_time": 0, "end_time": 95},
                {"title": "The Bridge", "start_time": 95, "end_time": 754},
            ],
            "width": 1280,
            "height": 720,
            "vcodec": "avc1.64001F",
            "acodec": "mp4a.40.2",
            "ext": "mp4",
            "subtitles": {"en": [{"ext": "vtt", "name": "English"}]},
            "automatic_captions": {
                "en": [{"ext": "vtt", "name": "English"}],
                "de": [{"ext": "vtt", "name": "German"}],
            },
            "formats": [
                {"format_id": "136", "ext": "mp4", "vcodec": "avc1.4d401f", "acodec": "none", "height": 720, "filesize": 2000},
                {"format_id": "140", "ext": "m4a", "vcodec": "none", "acodec": "mp4a.40.2", "filesize": 500},
            ],
        })
    return info


def fail(message):
    sys.stderr.write(f"ERROR: [clips] {message}\n")
    sys.exit(1)


vid = address.rstrip("/").rsplit("/", 1)[-1]
if vid == "bot":
    fail("bot: Sign in to confirm you're not a bot. Use --cookies-from-browser or --cookies")
if vid == "members":
    fail("members: Join this channel to get access to members-only content")

if "--dump-single-json" in args:
    if "/list/" in address:
        print(json.dumps({
            "_type": "playlist",
            "id": vid,
            "title": f"Made-up list {vid}",
            "uploader": "Made-up Maker",
            "webpage_url": address,
            "entries": [video("one", True), video("two", True)],
        }))
    else:
        print(json.dumps(video(vid)))
    sys.exit(0)

folder = option("-P") or "."
limit = option("--max-filesize")
if limit is not None and int(limit) < len(VIDEO):
    print(f"[download] File is larger than max-filesize ({len(VIDEO)} bytes > {limit} bytes). Aborting.")
    sys.exit(0)
os.makedirs(folder, exist_ok=True)
print(f"[download] Destination: {os.path.join(folder, 'video.mp4')}")
print(f"AV>{len(VIDEO) // 2}|{len(VIDEO)}|NA|1000|1")
print(f"AV>{len(VIDEO)}|{len(VIDEO)}|NA|1000|0")
with open(os.path.join(folder, "video.mp4"), "wb") as out:
    out.write(VIDEO)
with open(os.path.join(folder, "video.info.json"), "w", encoding="utf-8") as out:
    json.dump(video(vid), out)
if "--write-thumbnail" in args:
    with open(os.path.join(folder, "video.jpg"), "wb") as out:
        out.write(b"\xff\xd8\xff\xe0made-up picture")
if "--write-subs" in args:
    for language in (option("--sub-langs") or "").split(","):
        own = language == "en"
        if own or ("--write-auto-subs" in args and language == "de"):
            with open(os.path.join(folder, f"video.{language}.vtt"), "w", encoding="utf-8") as out:
                out.write("WEBVTT\n\n00:00.000 --> 00:02.000\nMade-up words.\n")
sys.exit(0)
