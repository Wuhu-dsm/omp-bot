use serde::{Deserialize, Serialize};
use thiserror::Error;

/// Strict maximum Plane B chunk payload size: 512 KiB.
pub const MAX_BLOB_CHUNK_BYTES: usize = 512 * 1024;

#[derive(Debug, Error, PartialEq, Eq)]
pub enum BlobError {
    #[error("chunk size limit {0} must be within 1..={MAX_BLOB_CHUNK_BYTES}")]
    InvalidChunkLimit(usize),
    #[error("chunk {index} exceeds maximum allowed bytes ({len} > {MAX_BLOB_CHUNK_BYTES})")]
    ChunkTooLarge { index: u32, len: usize },
    #[error("empty chunk list cannot reassemble blob")]
    EmptyChunks,
    #[error("blob_id mismatch at chunk {index}: expected {expected}, got {actual}")]
    BlobIdMismatch {
        index: u32,
        expected: String,
        actual: String,
    },
    #[error("non-contiguous or unexpected chunk index: expected {expected}, got {actual}")]
    SequenceMismatch { expected: u32, actual: u32 },
    #[error("total_chunks mismatch at chunk {index}: expected {expected}, got {actual}")]
    TotalCountMismatch {
        index: u32,
        expected: u32,
        actual: u32,
    },
    #[error("total_bytes mismatch at chunk {index}: expected {expected}, got {actual}")]
    TotalBytesMismatch {
        index: u32,
        expected: u64,
        actual: u64,
    },
    #[error("declared total_bytes {declared} does not match actual chunk bytes {actual}")]
    LengthMismatch { declared: u64, actual: u64 },
    #[error("blob byte length overflows platform capacity")]
    SizeOverflow,
    #[error("incomplete or mismatched chunk count: expected {expected} chunks, got {actual}")]
    Incomplete { expected: u32, actual: usize },
}

/// Plane B chunked binary/text transfer unit (always <= 512 KiB).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BlobChunk {
    pub blob_id: String,
    pub chunk_index: u32,
    pub total_chunks: u32,
    pub total_bytes: u64,
    pub mime_type: String,
    pub data: Vec<u8>,
}

/// Split `bytes` into Plane B chunks guaranteed `<= MAX_BLOB_CHUNK_BYTES`.
pub fn chunk_blob(
    blob_id: impl Into<String>,
    mime_type: impl Into<String>,
    bytes: &[u8],
    max_chunk_bytes: usize,
) -> Result<Vec<BlobChunk>, BlobError> {
    if max_chunk_bytes == 0 || max_chunk_bytes > MAX_BLOB_CHUNK_BYTES {
        return Err(BlobError::InvalidChunkLimit(max_chunk_bytes));
    }

    let blob_id = blob_id.into();
    let mime_type = mime_type.into();
    let total_bytes = bytes.len() as u64;

    if bytes.is_empty() {
        return Ok(vec![BlobChunk {
            blob_id,
            chunk_index: 0,
            total_chunks: 1,
            total_bytes: 0,
            mime_type,
            data: Vec::new(),
        }]);
    }

    let slices: Vec<&[u8]> = bytes.chunks(max_chunk_bytes).collect();
    let total_chunks = slices.len() as u32;
    Ok(slices
        .into_iter()
        .enumerate()
        .map(|(idx, slice)| BlobChunk {
            blob_id: blob_id.clone(),
            chunk_index: idx as u32,
            total_chunks,
            total_bytes,
            mime_type: mime_type.clone(),
            data: slice.to_vec(),
        })
        .collect())
}

/// Reassemble validated Plane B chunks back into the original byte buffer.
pub fn reassemble_blob(chunks: &[BlobChunk]) -> Result<Vec<u8>, BlobError> {
    let first = chunks.first().ok_or(BlobError::EmptyChunks)?;
    let expected_total = first.total_chunks;
    if expected_total == 0 {
        return Err(BlobError::EmptyChunks);
    }
    if chunks.len() != expected_total as usize {
        return Err(BlobError::Incomplete {
            expected: expected_total,
            actual: chunks.len(),
        });
    }

    let expected_id = &first.blob_id;
    let declared_bytes = first.total_bytes;
    let mut actual_bytes: u64 = 0;

    for (pos, chunk) in chunks.iter().enumerate() {
        let expected_idx = pos as u32;
        if chunk.data.len() > MAX_BLOB_CHUNK_BYTES {
            return Err(BlobError::ChunkTooLarge {
                index: chunk.chunk_index,
                len: chunk.data.len(),
            });
        }
        if &chunk.blob_id != expected_id {
            return Err(BlobError::BlobIdMismatch {
                index: chunk.chunk_index,
                expected: expected_id.clone(),
                actual: chunk.blob_id.clone(),
            });
        }
        if chunk.total_chunks != expected_total {
            return Err(BlobError::TotalCountMismatch {
                index: chunk.chunk_index,
                expected: expected_total,
                actual: chunk.total_chunks,
            });
        }
        if chunk.total_bytes != declared_bytes {
            return Err(BlobError::TotalBytesMismatch {
                index: chunk.chunk_index,
                expected: declared_bytes,
                actual: chunk.total_bytes,
            });
        }
        if chunk.chunk_index != expected_idx {
            return Err(BlobError::SequenceMismatch {
                expected: expected_idx,
                actual: chunk.chunk_index,
            });
        }
        actual_bytes = actual_bytes
            .checked_add(chunk.data.len() as u64)
            .ok_or(BlobError::SizeOverflow)?;
    }

    if actual_bytes != declared_bytes {
        return Err(BlobError::LengthMismatch {
            declared: declared_bytes,
            actual: actual_bytes,
        });
    }

    let alloc_cap = usize::try_from(actual_bytes).map_err(|_| BlobError::SizeOverflow)?;
    let mut out = Vec::with_capacity(alloc_cap);
    for chunk in chunks {
        out.extend_from_slice(&chunk.data);
    }
    Ok(out)
}
