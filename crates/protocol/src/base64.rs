//! Shared attachment and text blob decoding.
pub fn decode_base64(input: &str) -> Result<Vec<u8>, String> {
    let bytes: Vec<u8> = input.bytes().filter(|b| !b.is_ascii_whitespace()).collect();
    if bytes.is_empty() {
        return Ok(Vec::new());
    }
    if bytes.len() % 4 != 0 {
        return Err("invalid base64 length".into());
    }
    let val = |c: u8| -> Result<u8, String> {
        match c {
            b'A'..=b'Z' => Ok(c - b'A'),
            b'a'..=b'z' => Ok(c - b'a' + 26),
            b'0'..=b'9' => Ok(c - b'0' + 52),
            b'+' => Ok(62),
            b'/' => Ok(63),
            _ => Err(format!("invalid base64 byte {c}")),
        }
    };
    let mut out = Vec::with_capacity((bytes.len() / 4) * 3);
    for (idx, quad) in bytes.chunks_exact(4).enumerate() {
        let is_last = (idx + 1) * 4 == bytes.len();
        let (a, b) = (val(quad[0])?, val(quad[1])?);
        let (c_pad, d_pad) = (quad[2] == b'=', quad[3] == b'=');
        if (c_pad && !d_pad) || ((c_pad || d_pad) && !is_last) {
            return Err("invalid base64 padding".into());
        }
        let c = if c_pad { 0 } else { val(quad[2])? };
        let d = if d_pad { 0 } else { val(quad[3])? };
        let triple = (u32::from(a) << 18) | (u32::from(b) << 12) | (u32::from(c) << 6) | u32::from(d);
        out.push((triple >> 16) as u8);
        if !c_pad {
            out.push(((triple >> 8) & 0xff) as u8);
        }
        if !d_pad {
            out.push((triple & 0xff) as u8);
        }
    }
    Ok(out)
}
