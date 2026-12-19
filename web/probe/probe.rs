#[no_mangle]
pub extern "C" fn sour_cream_probe(input: u32) -> u32 {
    // Exercise the Rust allocator as well as the C ABI, not just a constant return.
    let mut values = Vec::with_capacity(2);
    values.push(input);
    values.push(7_u32);
    std::hint::black_box(&mut values);
    values.into_iter().fold(0_u32, u32::wrapping_add)
}
