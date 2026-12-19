(function (root) {
  const PBKDF2_ITERATIONS = 100000;
  const HASH_BITS = 256;

  function bytesToHex(bytes) {
    return Array.from(bytes)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }

  function hexToBytes(hex) {
    if (!hex || typeof hex !== 'string' || hex.length % 2 !== 0) {
      return new Uint8Array(0);
    }
    const bytes = new Uint8Array(hex.length / 2);
    for (let i = 0; i < hex.length; i += 2) {
      bytes[i / 2] = parseInt(hex.slice(i, i + 2), 16);
    }
    return bytes;
  }

  function timingSafeEqualHex(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) {
      return false;
    }
    let diff = 0;
    for (let i = 0; i < a.length; i++) {
      diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    }
    return diff === 0;
  }

  function getSubtleCrypto() {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      return crypto.subtle;
    }
    if (typeof globalThis !== 'undefined' && globalThis.crypto && globalThis.crypto.subtle) {
      return globalThis.crypto.subtle;
    }
    throw new Error('Web Crypto API is unavailable in this environment.');
  }

  function getRandomValues(arr) {
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
      return crypto.getRandomValues(arr);
    }
    if (typeof globalThis !== 'undefined' && globalThis.crypto && globalThis.crypto.getRandomValues) {
      return globalThis.crypto.getRandomValues(arr);
    }
    throw new Error('Secure random generator is unavailable in this environment.');
  }

  function normalizeProfileName(raw) {
    if (!raw || typeof raw !== 'string') return '';
    return raw
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\/(www\.|old\.|new\.)?reddit\.com\//i, '')
      .replace(/^\/?(user|u)\//i, '')
      .replace(/[/?#].*$/, '')
      .trim();
  }

  async function hashPassword(password, saltHex) {
    if (!password || typeof password !== 'string') {
      throw new Error('Password must be a non-empty string.');
    }
    const subtle = getSubtleCrypto();
    const encoder = new TextEncoder();
    const salt = saltHex ? hexToBytes(saltHex) : getRandomValues(new Uint8Array(16));

    const keyMaterial = await subtle.importKey(
      'raw',
      encoder.encode(password),
      { name: 'PBKDF2' },
      false,
      ['deriveBits']
    );

    const derivedBits = await subtle.deriveBits(
      {
        name: 'PBKDF2',
        salt,
        iterations: PBKDF2_ITERATIONS,
        hash: 'SHA-256'
      },
      keyMaterial,
      HASH_BITS
    );

    return {
      hash: bytesToHex(new Uint8Array(derivedBits)),
      salt: bytesToHex(salt)
    };
  }

  async function verifyPassword(password, storedHash, storedSalt) {
    if (!password || !storedHash || !storedSalt) return false;
    const { hash } = await hashPassword(password, storedSalt);
    return timingSafeEqualHex(hash, storedHash);
  }

  function formatRemainingMs(ms) {
    const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    const pad = (n) => String(n).padStart(2, '0');
    if (hours > 0) {
      return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
    }
    return `${pad(minutes)}:${pad(seconds)}`;
  }

  function getUnlockCooldownState(now, unlockReadyAt) {
    if (!unlockReadyAt || typeof unlockReadyAt !== 'number') {
      return 'idle';
    }
    return now >= unlockReadyAt ? 'ready' : 'pending';
  }

  const RNBAuth = {
    PBKDF2_ITERATIONS,
    normalizeProfileName,
    hashPassword,
    verifyPassword,
    formatRemainingMs,
    getUnlockCooldownState
  };

  root.RNBAuth = RNBAuth;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = RNBAuth;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
