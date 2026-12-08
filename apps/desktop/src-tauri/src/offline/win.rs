//! Small helpers for WebView2's interfaces (Windows only).

use windows::{
    core::{Result, PWSTR},
    Win32::System::Com::IStream,
};

/// A text WebView2 hands out through `get`, freed once read.
///
/// # Safety
/// `get` must write a text WebView2 allocated, or nothing, as its getters do.
pub unsafe fn take(get: impl FnOnce(*mut PWSTR) -> Result<()>) -> Result<String> {
    let mut text = PWSTR::null();
    get(&mut text)?;
    Ok(webview2_com::take_pwstr(text))
}

/// The bytes of a stream, at most `max`; an error when there are more.
///
/// # Safety
/// `stream` must be a stream WebView2 handed over, read on its thread.
#[cfg_attr(not(feature = "downloads"), allow(dead_code))]
pub unsafe fn read_stream(stream: &IStream, max: usize) -> Result<Vec<u8>> {
    let mut body = Vec::new();
    let mut buffer = vec![0u8; 64 * 1024];
    loop {
        let mut read: u32 = 0;
        // SAFETY: the buffer is as long as the length given.
        unsafe {
            stream
                .Read(
                    buffer.as_mut_ptr().cast(),
                    u32::try_from(buffer.len()).unwrap_or(u32::MAX),
                    Some(&mut read),
                )
                .ok()?;
        }
        if read == 0 {
            return Ok(body);
        }
        body.extend_from_slice(&buffer[..read as usize]);
        if body.len() > max {
            return Err(windows::core::Error::from_hresult(
                windows::Win32::Foundation::E_OUTOFMEMORY,
            ));
        }
    }
}
