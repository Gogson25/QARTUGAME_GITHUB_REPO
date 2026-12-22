import { spawn } from 'child_process';

const vite = spawn('npx', ['vite', '--port=3000', '--host=127.0.0.1'], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
});

setTimeout(() => {
  const tsc = spawn('npx', ['tsc', '-p', 'tsconfig.electron.json'], {
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  tsc.on('exit', (code) => {
    if (code !== 0) {
      vite.kill();
      process.exit(code ?? 1);
    }
    const electron = spawn('npx', ['electron', '.'], {
      stdio: 'inherit',
      env: { ...process.env, VITE_DEV_SERVER_URL: 'http://127.0.0.1:3000' },
      shell: process.platform === 'win32',
    });
    electron.on('exit', () => {
      vite.kill();
      process.exit(0);
    });
  });
}, 2500);
