use std::{mem, sync::OnceLock};

use dispatch2::DispatchQueue;
use objc2::{
    ffi::{class_addMethod, class_getInstanceMethod},
    msg_send,
    runtime::{AnyClass, AnyObject, Imp, Sel},
    sel, MainThreadMarker,
};
use objc2_app_kit::{NSApplication, NSApplicationTerminateReply};
use tauri::{AppHandle, Manager};

use crate::window_close::WindowClose;

static APP: OnceLock<AppHandle> = OnceLock::new();

pub(crate) fn install(app: &AppHandle) -> Result<(), &'static str> {
    let main = MainThreadMarker::new().ok_or("The macOS quit guard requires the main thread.")?;
    let native = NSApplication::sharedApplication(main);
    // Read the current delegate without taking ownership. AppKit and Tao
    // keep it alive on this thread for the main event loop.
    let delegate: *const AnyObject = unsafe { msg_send![&*native, delegate] };
    let Some(delegate) = (unsafe { delegate.as_ref() }) else {
        return Err("The macOS application delegate is unavailable.");
    };
    let class = delegate.class();
    let selector = sel!(applicationShouldTerminate:);
    // This fills the one missing selector in the pinned Tao delegate. Leave
    // a future delegate's own implementation and every other method alone.
    if class.name() != c"TaoAppDelegateParent"
        || !unsafe { class_getInstanceMethod(class, selector) }.is_null()
    {
        return Err("The macOS application delegate does not support this quit guard.");
    }
    APP.set(app.clone())
        .map_err(|_| "The macOS quit guard is already registered.")?;

    // NSApplicationDelegate declares NSUInteger applicationShouldTerminate:
    // (NSApplication *). All supported macOS targets are 64-bit.
    let callback: unsafe extern "C-unwind" fn(
        &AnyObject,
        Sel,
        &NSApplication,
    ) -> NSApplicationTerminateReply = should_terminate;
    let implementation: Imp = unsafe { mem::transmute(callback) };
    let added = unsafe {
        class_addMethod(
            std::ptr::from_ref::<AnyClass>(class).cast_mut(),
            selector,
            implementation,
            c"Q@:@".as_ptr(),
        )
    };
    if !added.as_bool() {
        return Err("The macOS quit guard could not be registered.");
    }
    Ok(())
}

unsafe extern "C-unwind" fn should_terminate(
    _: &AnyObject,
    _: Sel,
    _: &NSApplication,
) -> NSApplicationTerminateReply {
    let Some(app) = APP.get() else {
        return NSApplicationTerminateReply::TerminateCancel;
    };
    app.state::<WindowClose>().confirm_macos_termination()
}

pub(crate) fn reply(approved: bool) {
    // AppKit can call Tao's termination handler synchronously during a
    // positive reply. Schedule outside the event-loop callback and its lock.
    DispatchQueue::main().exec_async(move || {
        if let Some(main) = MainThreadMarker::new() {
            NSApplication::sharedApplication(main).replyToApplicationShouldTerminate(approved);
        }
    });
}
