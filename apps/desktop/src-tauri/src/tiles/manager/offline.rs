//! The pictures a kept data file names, fetched for a game's offline copy
//! of its site (see `offline/pictures.rs`): a download job of their own,
//! under the key `<pack id>#offline` ([`offline_key`]), done as the pictures
//! of pages are: in the same line as every download, with the
//! computer-wide lock, the app's own User-Agent and no cookie or referrer,
//! the same rules for redirects, errors, refusals and web pages (see
//! `download.rs`): a picture that cannot be kept is skipped, a refusal stops
//! the job; one picture at a time, with the pause of the site's rules file
//! for its pictures, or else of the person's download settings; pause,
//! resume and cancel; progress in the Downloads panel and the activity log.
//!
//! The job writes into a folder of its own in the copy, never the game's
//! own files, so it holds no lock of the game folder while it fetches: a
//! page saved meanwhile is not held up. Once it ends, however it ends, the
//! pictures it kept are added to the copy under that lock.

use std::sync::Arc;

use super::*;
use crate::offline::pictures::{self, Wanted, MAX_PICTURE_BYTES};
use crate::tiles::download::Transform;

/// The key of a game's job of offline pictures among the download jobs.
pub const OFFLINE_SUFFIX: &str = "#offline";

pub fn offline_key(pack_id: &str) -> String {
    format!("{pack_id}{OFFLINE_SUFFIX}")
}

/// What the job and the activity log call its pictures.
const NAME: &str = "Offline site pictures";

impl DownloadManager {
    /// The current or last job of offline pictures of a game.
    pub fn offline_pictures_snapshot(&self, pack_id: &str) -> Option<Snapshot> {
        self.snapshot(&offline_key(pack_id))
    }

    /// Starts fetching the pictures at `addresses` that the offline copy of
    /// game `pack_id` does not hold yet (see [`pictures::wanted`]) and adding
    /// them to it. Errs when none is left to fetch, or one is under way.
    /// Blocking: it reads the copy's list of addresses.
    pub fn start_offline_pictures(
        self: &Arc<Self>,
        pack_id: &str,
        addresses: &[String],
    ) -> Result<Snapshot, String> {
        let folder = self
            .pack_folder(pack_id)
            .ok_or_else(|| "The game is not in the Library.".to_owned())?;
        let key = offline_key(pack_id);
        if lock(&self.schedule)
            .jobs
            .get(&key)
            .is_some_and(|job| !job.finished)
        {
            return Err(
                "The offline site pictures of this game are already downloading or waiting their turn."
                    .to_owned(),
            );
        }
        let wanted = pictures::wanted(&folder, addresses)?;
        if wanted.is_empty() {
            return Err("The offline copy holds every picture its data files name.".to_owned());
        }
        let asked: Vec<String> = wanted.iter().map(|one| one.url.clone()).collect();
        self.start_offline_job(pack_id, folder, wanted, asked)
    }

    /// Starts the job of [`Self::start_offline_pictures`] for `wanted`, each
    /// asked for at the address of `asked` at the same place (its own
    /// address, but in a test of this computer's server).
    fn start_offline_job(
        self: &Arc<Self>,
        pack_id: &str,
        folder: PathBuf,
        wanted: Vec<Wanted>,
        asked: Vec<String>,
    ) -> Result<Snapshot, String> {
        let key = offline_key(pack_id);
        let client =
            http_client().map_err(|error| format!("Could not start downloading: {error}"))?;
        let title = read_head(&folder).map_or_else(|_| pack_id.to_owned(), |head| head.title);
        let total = wanted.len() as u64;
        let mut picture_hosts: Vec<String> = asked.iter().map(|one| host_of(one)).collect();
        picture_hosts.sort();
        picture_hosts.dedup();
        // One picture at a time, at the pace of the site's rules file for
        // its pictures or else of the person's download settings.
        let (pace, from_file) = self.photo_pace_of(&picture_hosts);
        let pace = Pace {
            concurrency: 1,
            ..pace
        };
        let store = TileStore::new(pictures::incoming_dir(&folder), None);
        let mut schedule = lock(&self.schedule);
        if schedule.jobs.get(&key).is_some_and(|job| !job.finished) {
            return Err(
                "The offline site pictures of this game are already downloading or waiting their turn."
                    .to_owned(),
            );
        }
        let status_revision = schedule
            .jobs
            .get(&key)
            .map_or(0, |job| lock(&job.progress).snapshot.status_revision);
        let now = Instant::now();
        let progress = Arc::new(Mutex::new(Progress {
            snapshot: Snapshot {
                pack_id: pack_id.to_owned(),
                title: title.clone(),
                detail: Detail::Full,
                state: JobState::Queued,
                reason: None,
                stop_detail: None,
                queue_position: None,
                waiting_for: None,
                maps: vec![MapProgress {
                    map_id: "offline".to_owned(),
                    name: NAME.to_owned(),
                    done: 0,
                    total,
                }],
                done: 0,
                total,
                saved: 0,
                missing: 0,
                not_asked: 0,
                failed: 0,
                bytes: 0,
                tiles_per_second: 0.0,
                bytes_per_second: 0.0,
                seconds_left: Some(estimate_seconds(&pace, total, total * 8_000)),
                status_revision,
                finished_at: None,
                failures: Vec::new(),
            },
            layer_maps: vec![0],
            recent: VecDeque::new(),
            started: now,
            created: now,
            logged_at: now,
            logged_done: 0,
            denied: 0,
        }));
        // A picture that cannot be kept is skipped: only pictures that get
        // no answer at all, ten in a row, stop the job (a lost connection),
        // and so does a refusal.
        let settings = Settings {
            concurrency: 1,
            max_tile_bytes: MAX_PICTURE_BYTES,
            stop_only_without_answer: true,
            ..self.settings.clone()
        };
        // Pictures are kept as the site sent them: a GIF or a drawing too.
        let keep_as_sent: Transform = Arc::new(|_: &Task, bytes: Vec<u8>| Ok(bytes));
        let (control, receiver) = watch::channel(Control::Pause);
        let downloader = Arc::new(
            Downloader::new(client, settings, store, receiver)
                .with_pace(Arc::new(Mutex::new(pace)))
                .with_log(self.log.clone())
                .with_transform(keep_as_sent),
        );
        let mut sites: Vec<String> = asked
            .iter()
            .filter_map(|one| {
                reqwest::Url::parse(one).ok().and_then(|url| {
                    url.host_str().map(|host| match url.port() {
                        Some(port) => format!("{host}:{port}"),
                        None => host.to_owned(),
                    })
                })
            })
            .collect();
        sites.sort();
        sites.dedup();
        schedule.jobs.insert(
            key.clone(),
            Job {
                pack_id: key.clone(),
                title: format!("{NAME} of {title}"),
                control,
                progress: Arc::clone(&progress),
                downloader: Arc::clone(&downloader),
                finished: false,
                paused: false,
                lock: None,
                photos: true,
                hosts: sites,
            },
        );
        schedule.queue.push_back(key.clone());
        drop(schedule);

        let this = Arc::clone(self);
        let label: Arc<str> = Arc::from(NAME);
        let tasks: Vec<Task> = wanted
            .iter()
            .zip(asked)
            .map(|(one, url)| Task {
                label: Some(Arc::clone(&label)),
                ..Task::new(0, url, one.file.clone())
            })
            .collect();
        let job_key = key.clone();
        let game = pack_id.to_owned();
        tokio::spawn(async move {
            this.log.info(
                Area::Download,
                format!(
                    "Download started: {NAME} of {title} ({game}), {total} pictures its offline copy's data files name and it does not hold yet, one at a time{} | from {} | settings: {}",
                    if from_file.is_some() {
                        ", at the pace of the site's rules file"
                    } else {
                        ""
                    },
                    picture_hosts.join(", "),
                    pace.describe(),
                ),
            );
            let on_outcome: OnOutcome = {
                let progress = Arc::clone(&progress);
                let log = this.log.clone();
                Arc::new(move |task: &Task, outcome: &Outcome| {
                    let line = {
                        let mut progress = lock(&progress);
                        progress.record(task, outcome);
                        if matches!(outcome, Outcome::Saved(_)) {
                            progress.snapshot.status_revision += 1;
                        }
                        if let Outcome::Failed(reason) = outcome {
                            let failure = photos::failed_picture(task, reason);
                            log.warn(Area::Download, photos::failure_line(&failure));
                            let failures = &mut progress.snapshot.failures;
                            if failures.len() < MAX_LISTED_FAILURES {
                                failures.push(failure);
                            }
                        }
                        progress.progress_line()
                    };
                    if let Some(line) = line {
                        log.info(Area::Download, line);
                    }
                })
            };
            let mut result = downloader.run(Arc::new(tasks), on_outcome).await;
            if result.is_ok() {
                result = downloader.commit_pending();
            }
            // What was kept goes into the copy, however the job ended.
            let kept: Vec<Wanted> = wanted;
            let place = folder.clone();
            let folded = tokio::task::spawn_blocking(move || pictures::fold(&place, &kept)).await;
            match folded {
                Ok(Ok(folded)) => this
                    .log
                    .info(Area::Import, pictures::folded_line(&folded, &game)),
                Ok(Err(error)) => this.log.warn(
                    Area::Import,
                    format!("Could not add the pictures to the offline copy of {game}: {error}"),
                ),
                Err(error) => this.log.warn(
                    Area::Import,
                    format!("Could not add the pictures to the offline copy of {game}: {error}"),
                ),
            }
            this.finish(&job_key, Detail::Full, result);
        });
        self.dispatch();
        let snapshot = self.snapshot(&key).expect("just added");
        if snapshot.state == JobState::Queued {
            self.log.info(
                Area::Download,
                format!(
                    "Download of the offline site pictures of {pack_id} is queued, number {} in line",
                    snapshot.queue_position.unwrap_or(0),
                ),
            );
        }
        Ok(snapshot)
    }
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use super::*;
    use crate::{
        activity::ActivityLog,
        offline::{
            keep::{keep, Captured},
            store,
        },
        tiles::{
            download::tests::{ensure_crypto, MockServer, Reply},
            store::tests::TempDir,
        },
    };

    fn webp(tag: u8) -> Vec<u8> {
        let mut bytes = b"RIFF\0\0\0\0WEBPVP8 ".to_vec();
        bytes.extend_from_slice(&[tag; 20]);
        bytes
    }

    /// A game folder whose offline copy holds a planner of files.example.org and one picture.
    fn game(dir: &Path) {
        fs::create_dir_all(dir).unwrap();
        fs::write(
            dir.join("manifest.json"),
            r#"{"schemaVersion":2,"gameId":"t","title":"Lantern Quest","packVersion":"1.0.0"}"#,
        )
        .unwrap();
        keep(
            dir,
            vec![
                Captured {
                    url: "https://builds.example.org/lq/planner".to_owned(),
                    content_type: "text/html".to_owned(),
                    body: b"<html></html>".to_vec(),
                },
                Captured {
                    url: "https://files.example.org/pictures/1.png".to_owned(),
                    content_type: "image/webp".to_owned(),
                    body: webp(1),
                },
            ],
            &[
                "builds.example.org".to_owned(),
                "files.example.org".to_owned(),
            ],
            &[],
        )
        .unwrap();
    }

    fn manager(dir: &TempDir, pack_dir: &Path) -> Arc<DownloadManager> {
        let registry = PackRegistry::default();
        registry.register_folder("t", pack_dir).unwrap();
        Arc::new(
            DownloadManager::with_settings(
                dir.0.join("data"),
                registry,
                Settings {
                    delay: Duration::from_millis(1),
                    backoff: Duration::from_millis(1),
                    ..Settings::default()
                },
            )
            .with_log(ActivityLog::new(dir.0.join("logs"), "Atlas", "0.4.4")),
        )
    }

    async fn wait_done(manager: &DownloadManager) -> Snapshot {
        for _ in 0..400 {
            let snapshot = manager.offline_pictures_snapshot("t").unwrap();
            if snapshot.finished_at.is_some() {
                return snapshot;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        panic!("the job did not end");
    }

    /// The job for pictures 1 to 4 of files.example.org, asked of `server`.
    fn start(manager: &Arc<DownloadManager>, pack_dir: &Path, server: &MockServer) -> Snapshot {
        let addresses: Vec<String> = (1..=4)
            .map(|n| format!("https://files.example.org/pictures/{n}.png"))
            .collect();
        let wanted = pictures::wanted(pack_dir, &addresses).unwrap();
        let asked = wanted
            .iter()
            .map(|one| server.url(reqwest::Url::parse(&one.url).unwrap().path()))
            .collect();
        manager
            .start_offline_job("t", pack_dir.to_owned(), wanted, asked)
            .unwrap()
    }

    #[tokio::test]
    async fn fetches_the_pictures_one_at_a_time_and_adds_them_to_the_copy() {
        ensure_crypto();
        let server = MockServer::start(Arc::new(|path: &str, _| match path {
            "/pictures/2.png" => Reply::image(webp(2)).header("content-type", "image/webp"),
            "/pictures/3.png" => Reply::image(webp(3)),
            _ => Reply::status(404),
        }))
        .await;
        let dir = TempDir::new("offline-pictures");
        let pack_dir = dir.0.join("pack");
        game(&pack_dir);
        let manager = manager(&dir, &pack_dir);
        let started = start(&manager, &pack_dir, &server);
        assert_eq!(started.total, 3);
        assert!(manager.is_active("t"));
        let entry = manager
            .jobs()
            .into_iter()
            .find(|entry| entry.key == "t#offline")
            .unwrap();
        assert_eq!(
            (entry.pack_id.as_str(), entry.kind),
            ("t", JobKind::Offline)
        );
        let done = wait_done(&manager).await;
        assert_eq!(done.state, JobState::Done, "{:?}", done.reason);
        assert_eq!((done.saved, done.missing), (2, 1));
        // The one picture the copy held was not asked for; one at a time, as the app.
        let seen = server.seen();
        assert_eq!(seen.len(), 3);
        assert!(
            server
                .in_flight_max
                .load(std::sync::atomic::Ordering::SeqCst)
                <= 1
        );
        for request in &seen {
            assert_eq!(
                request.headers.get("user-agent").map(String::as_str),
                Some(crate::tiles::download::USER_AGENT)
            );
            assert!(!request.headers.contains_key("cookie"));
            assert!(!request.headers.contains_key("referer"));
        }
        let index = store::read_index(&pack_dir).unwrap();
        for n in [2, 3] {
            let url = format!("https://files.example.org/pictures/{n}.png");
            let saved = index.answers.iter().find(|saved| saved.url == url).unwrap();
            assert_eq!(saved.content_type, "image/webp");
        }
        assert_eq!(index.answers.len(), 4);
        // The one the server did not have is not asked for again; nothing else is left.
        let again: Vec<String> = (1..=4)
            .map(|n| format!("https://files.example.org/pictures/{n}.png"))
            .collect();
        assert!(pictures::wanted(&pack_dir, &again).unwrap().is_empty());
        assert!(manager.start_offline_pictures("t", &again).is_err());
        let left: Vec<_> = fs::read_dir(pictures::incoming_dir(&pack_dir))
            .unwrap()
            .flatten()
            .collect();
        assert_eq!(left.len(), 1);
        // No job record is kept for it.
        assert!(!pack_dir.join(META_DIR).join(JOB_FILE).exists());
    }

    #[tokio::test]
    async fn stops_on_a_refusal_and_keeps_what_came_before() {
        ensure_crypto();
        let server = MockServer::start(Arc::new(|path: &str, _| match path {
            "/pictures/2.png" => Reply::image(webp(2)),
            _ => Reply::status(403),
        }))
        .await;
        let dir = TempDir::new("offline-pictures-refused");
        let pack_dir = dir.0.join("pack");
        game(&pack_dir);
        let manager = manager(&dir, &pack_dir);
        start(&manager, &pack_dir, &server);
        let stopped = wait_done(&manager).await;
        assert_eq!(stopped.state, JobState::Stopped);
        assert!(stopped.reason.unwrap().contains("refused"));
        assert_eq!(server.seen().len(), 2);
        let index = store::read_index(&pack_dir).unwrap();
        assert!(index
            .answers
            .iter()
            .any(|saved| saved.url == "https://files.example.org/pictures/2.png"));
    }

    #[tokio::test]
    async fn stops_with_the_game_when_it_is_removed() {
        ensure_crypto();
        let server = MockServer::start(Arc::new(|_: &str, _| {
            Reply::image(webp(9)).delayed(Duration::from_millis(200))
        }))
        .await;
        let dir = TempDir::new("offline-pictures-stop");
        let pack_dir = dir.0.join("pack");
        game(&pack_dir);
        let manager = manager(&dir, &pack_dir);
        start(&manager, &pack_dir, &server);
        assert!(manager.stop_and_wait("t", Duration::from_secs(5)).await);
        assert!(!manager.is_active("t"));
        manager.forget("t");
        assert!(manager.offline_pictures_snapshot("t").is_none());
    }
}
