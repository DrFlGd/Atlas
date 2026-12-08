//! An offline copy of a site, for the person's own use: a game keeps the
//! answers its site's pages got, scripts included, when its site's rules
//! file asks for it (`offline`, see `siteRules.ts` in `@atlas/importer-api`),
//! and Atlas plays them back in a closed window with no network at all.
//!
//! - `store.rs`: what the copy holds in the game's folder, and how a request
//!   is answered from it (every build).
//! - `keep.rs`: keeping the answers a page read in the import window got
//!   (the app with downloads only, on Windows).
//! - `play.rs`: the "Offline site" window (every desktop build, on Windows).

#[cfg(feature = "downloads")]
pub mod keep;
pub mod play;
pub mod store;
#[cfg(windows)]
mod win;
