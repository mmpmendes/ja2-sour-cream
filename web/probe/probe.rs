#[no_mangle]
pub extern "C" fn sour_cream_probe(input: u32) -> u32 {
    // Mismatched Emscripten/Rust libc layouts can return a bogus file length
    // even when linking and basic arithmetic work.
    let path = "/tmp/sc11-probe.txt";
    let fs_ok = std::fs::write(path, b"{}").is_ok()
        && std::fs::metadata(path).is_ok_and(|metadata| metadata.len() == 2)
        && std::fs::read_to_string(path).is_ok_and(|contents| contents == "{}");
    let _ = std::fs::remove_file(path);
    if !fs_ok {
        return 0;
    }

    let mut values = Vec::with_capacity(2);
    values.push(input);
    values.push(7_u32);
    std::hint::black_box(&mut values);
    values.into_iter().fold(0_u32, u32::wrapping_add)
}
