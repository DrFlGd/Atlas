//! An offline copy of a site, for the person's own use: a game keeps the
//! answers its site's pages got, scripts included, when its site's rules
//! file asks for it (`offline`, see `siteRules.ts` in `@atlas/importer-api`),
//! and Atlas plays them back in a closed window with no network at all.
//!
//! - `store.rs`: what the copy holds in the game's folder, and how a request
//!   is answered from it (every build).
//! - `keep.rs`: keeping the answers a page read in the import window got
//!   (the app with downloads only, on Windows).
//! - `pictures.rs`: the pictures a kept data file names, fetched after a
//!   session and added to the copy (the app with downloads only).
//! - `report.rs`: a report of a game's copy, one ZIP file the person saves
//!   for whoever writes the site's rules file (the app with downloads only).
//! - `play.rs`: the "Offline site" view over the reader (every desktop
//!   build, on Windows).
//! - `out.rs`: the same view popped out into a window of its own (every
//!   desktop build, on Windows).

#[cfg(feature = "downloads")]
pub mod keep;
#[cfg(not(target_os = "android"))]
pub mod out;
#[cfg(feature = "downloads")]
pub mod pictures;
pub mod play;
#[cfg(feature = "downloads")]
pub mod report;
pub mod store;
#[cfg(windows)]
mod win;
