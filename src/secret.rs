//! Secrets stored in the database (TOTP keys) are encrypted with a key kept outside it:
//! `SCRAPTRON_HOME/secret.key` (32 random bytes, mode 0600, made on first start), so a copy of the
//! database alone does not reveal them.

use chacha20poly1305::aead::{Aead, KeyInit};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};

#[derive(Clone)]
pub struct SecretBox {
    key: [u8; 32],
}

impl SecretBox {
    pub fn new(key: [u8; 32]) -> Self {
        Self { key }
    }

    /// A random key (tests, and the start of a new install).
    pub fn random() -> Self {
        use rand::RngCore;
        let mut key = [0u8; 32];
        rand::thread_rng().fill_bytes(&mut key);
        Self { key }
    }

    /// Loads `path`, or makes it (0600) when it does not exist yet.
    pub fn load_or_create(path: &std::path::Path) -> anyhow::Result<Self> {
        use std::io::Write;
        if let Ok(bytes) = std::fs::read(path) {
            let key: [u8; 32] = bytes.as_slice().try_into().map_err(|_| anyhow::anyhow!("{} must be 32 bytes", path.display()))?;
            return Ok(Self { key });
        }
        let b = Self::random();
        let mut f = crate::os::private_file(path, true)?;
        f.write_all(&b.key)?;
        Ok(b)
    }

    /// `nonce || ciphertext`, hex.
    pub fn seal(&self, plain: &[u8]) -> String {
        use rand::RngCore;
        let mut nonce = [0u8; 24];
        rand::thread_rng().fill_bytes(&mut nonce);
        let c = XChaCha20Poly1305::new((&self.key).into());
        let mut out = nonce.to_vec();
        out.extend(c.encrypt(XNonce::from_slice(&nonce), plain).expect("encrypt"));
        hex(&out)
    }

    pub fn open(&self, sealed: &str) -> Option<Vec<u8>> {
        let bytes = unhex(sealed)?;
        if bytes.len() < 24 {
            return None;
        }
        let c = XChaCha20Poly1305::new((&self.key).into());
        c.decrypt(XNonce::from_slice(&bytes[..24]), &bytes[24..]).ok()
    }
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

fn unhex(s: &str) -> Option<Vec<u8>> {
    if !s.len().is_multiple_of(2) {
        return None;
    }
    (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).ok()).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn seals_and_opens() {
        let b = SecretBox::random();
        let s = b.seal(b"totp secret");
        assert_eq!(b.open(&s).unwrap(), b"totp secret");
        assert_ne!(b.seal(b"totp secret"), s, "fresh nonce each time");
        assert!(SecretBox::random().open(&s).is_none(), "another key can't open it");
        assert!(b.open("zz").is_none());
    }
}
