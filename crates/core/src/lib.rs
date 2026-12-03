//! Muistikartta core: everything that touches files lives here, behind the
//! `VaultStore` trait. The UI talks to `api::Api` with page ids only.

pub mod api;
pub mod changelog;
pub mod frontmatter;
pub mod history;
pub mod id;
pub mod index;
pub mod markup;
pub mod names;
pub mod sample;
pub mod search;
pub mod settings;
pub mod trash;
pub mod vault;
pub mod watch;
pub mod workspace;

pub use api::Api;
pub use workspace::Workspace;

pub fn now_iso() -> String {
    chrono::Local::now()
        .format("%Y-%m-%dT%H:%M:%S%:z")
        .to_string()
}

pub fn sha256_hex(data: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    hex::encode(Sha256::digest(data))
}
