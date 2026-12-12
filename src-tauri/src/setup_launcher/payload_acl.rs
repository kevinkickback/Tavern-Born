use super::invalid;
use crate::windows_paths::current_token;
use cap_std::fs::Dir;
use std::{io, os::windows::io::AsRawHandle, ptr::null_mut};
use windows_sys::Win32::{
    Foundation::{LocalFree, ERROR_SUCCESS, GENERIC_ALL, GENERIC_WRITE},
    Security::{
        Authorization::{GetSecurityInfo, SE_FILE_OBJECT},
        EqualSid, GetAce, GetTokenInformation, IsWellKnownSid, TokenUser,
        WinBuiltinAdministratorsSid, WinCreatorOwnerRightsSid, WinLocalSystemSid,
        ACCESS_ALLOWED_ACE, ACE_HEADER, DACL_SECURITY_INFORMATION, INHERIT_ONLY_ACE,
        OWNER_SECURITY_INFORMATION, PSID, TOKEN_USER,
    },
    Storage::FileSystem::{
        DELETE, FILE_ADD_FILE, FILE_ADD_SUBDIRECTORY, FILE_DELETE_CHILD, FILE_WRITE_ATTRIBUTES,
        FILE_WRITE_EA, WRITE_DAC, WRITE_OWNER,
    },
    System::SystemServices::{ACCESS_ALLOWED_ACE_TYPE, ACCESS_DENIED_ACE_TYPE},
};

const MUTATING_ACCESS: u32 = GENERIC_ALL
    | GENERIC_WRITE
    | DELETE
    | FILE_ADD_FILE
    | FILE_ADD_SUBDIRECTORY
    | FILE_DELETE_CHILD
    | FILE_WRITE_ATTRIBUTES
    | FILE_WRITE_EA
    | WRITE_DAC
    | WRITE_OWNER;

struct Descriptor(*mut std::ffi::c_void);

impl Drop for Descriptor {
    fn drop(&mut self) {
        unsafe { LocalFree(self.0) };
    }
}

fn trusted_sid(sid: PSID, owner: PSID) -> bool {
    !sid.is_null()
        && unsafe {
            EqualSid(sid, owner) != 0
                || IsWellKnownSid(sid, WinLocalSystemSid) != 0
                || IsWellKnownSid(sid, WinBuiltinAdministratorsSid) != 0
        }
}

pub(super) fn require_private(directory: &Dir) -> io::Result<()> {
    let token = current_token()?;
    // This aligned buffer can hold TOKEN_USER and the security identifier it points to.
    let mut token_bytes = [0usize; 64];
    let mut written = 0;
    if unsafe {
        GetTokenInformation(
            token.as_raw_handle(),
            TokenUser,
            token_bytes.as_mut_ptr().cast(),
            std::mem::size_of_val(&token_bytes) as u32,
            &mut written,
        )
    } == 0
    {
        return Err(io::Error::last_os_error());
    }
    let user = unsafe { (*token_bytes.as_ptr().cast::<TOKEN_USER>()).User.Sid };
    let mut owner = null_mut();
    let mut acl = null_mut();
    let mut descriptor = null_mut();
    let result = unsafe {
        GetSecurityInfo(
            directory.as_raw_handle(),
            SE_FILE_OBJECT,
            OWNER_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION,
            &mut owner,
            null_mut(),
            &mut acl,
            null_mut(),
            &mut descriptor,
        )
    };
    if result != ERROR_SUCCESS {
        return Err(io::Error::from_raw_os_error(result as i32));
    }
    let _guard = Descriptor(descriptor);
    if acl.is_null() || !trusted_sid(owner, user) {
        return Err(invalid());
    }
    for index in 0..u32::from(unsafe { (*acl).AceCount }) {
        let mut raw = null_mut();
        if unsafe { GetAce(acl, index, &mut raw) } == 0 || raw.is_null() {
            return Err(invalid());
        }
        let header = unsafe { &*raw.cast::<ACE_HEADER>() };
        if u32::from(header.AceFlags) & INHERIT_ONLY_ACE != 0 {
            continue;
        }
        match u32::from(header.AceType) {
            ACCESS_DENIED_ACE_TYPE => (),
            ACCESS_ALLOWED_ACE_TYPE => {
                let access = unsafe { &*raw.cast::<ACCESS_ALLOWED_ACE>() };
                let trustee = std::ptr::from_ref(&access.SidStart).cast_mut().cast();
                let owner_rights = unsafe {
                    EqualSid(owner, user) != 0
                        && IsWellKnownSid(trustee, WinCreatorOwnerRightsSid) != 0
                };
                if access.Mask & MUTATING_ACCESS != 0
                    && !trusted_sid(trustee, user)
                    && !owner_rights
                {
                    return Err(invalid());
                }
            }
            _ => return Err(invalid()),
        }
    }
    Ok(())
}
