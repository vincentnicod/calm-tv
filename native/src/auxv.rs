//! The SDK libc predates getauxval, which current Rust startup code calls.
//! Read native words without allocation or Rust IO during runtime setup.
use libc::{ENOENT, O_CLOEXEC, O_RDONLY, c_ulong, close, open, read};

#[unsafe(no_mangle)]
pub extern "C" fn getauxval(kind: c_ulong) -> c_ulong {
    // SAFETY: no file creation flags, path is NUL-terminated, each read is
    // bounded by a native key-value pair, and the fd is private to this call.
    unsafe {
        let fd = open(c"/proc/self/auxv".as_ptr(), O_RDONLY | O_CLOEXEC);
        if fd >= 0 {
            let mut pair = [0 as c_ulong; 2];
            let size = size_of_val(&pair);
            while read(fd, pair.as_mut_ptr().cast(), size) == size as isize && pair[0] != 0 {
                if pair[0] == kind {
                    close(fd);
                    return pair[1];
                }
            }
            close(fd);
        }
        *libc::__errno_location() = ENOENT;
    }
    0
}
