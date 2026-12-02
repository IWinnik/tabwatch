// npm postinstall. macOS only: node-pty 1.1's prebuilt spawn-helper can lose its executable bit
// in the npm tarball, and then every tab fails with "posix_spawnp failed". Restore it.
// A no-op everywhere else, and it never fails the install.
try {
  if (process.platform === 'darwin') {
    const fs = require('fs');
    const path = require('path');
    const base = path.join(__dirname, '..', 'node_modules', 'node-pty');
    const dirs = [];
    try { for (const d of fs.readdirSync(path.join(base, 'prebuilds'))) if (d.startsWith('darwin-')) dirs.push(path.join(base, 'prebuilds', d)); } catch {}
    dirs.push(path.join(base, 'build', 'Release'));
    for (const d of dirs) {
      const f = path.join(d, 'spawn-helper');
      try { if (fs.existsSync(f)) fs.chmodSync(f, 0o755); } catch {}
    }
  }
} catch {}
