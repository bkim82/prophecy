// Makes a fresh checkout or worktree runnable. Runs as `predev` and as the
// orca.yaml setup hook. A new worktree has no node_modules and no gitignored
// .env*.local files, so `next dev` would fail without this.
//  1. Copies missing .env*.local files from the main checkout. Never overwrites.
//  2. Runs `npm ci` when package.json/package-lock.json changed since the last install.
// Uses only Node built-ins, so it works before node_modules exists.
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const log = (msg) => console.log(`[ensure-dev-env] ${msg}`);

function mainCheckout() {
  if (process.env.ORCA_ROOT_PATH) return path.resolve(process.env.ORCA_ROOT_PATH);
  try {
    // For a linked worktree the common dir is <main checkout>/.git.
    const common = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return path.dirname(common);
  } catch {
    return null;
  }
}

function copyEnvFiles() {
  const source = mainCheckout();
  if (!source || path.resolve(source).toLowerCase() === root.toLowerCase()) return;
  if (!existsSync(source)) return;
  const envFiles = readdirSync(source).filter((f) => /^\.env.*\.local$/.test(f));
  for (const file of envFiles) {
    const target = path.join(root, file);
    if (existsSync(target)) continue;
    copyFileSync(path.join(source, file), target);
    log(`copied ${file} from ${source}`);
  }
  if (!existsSync(path.join(root, ".env.local"))) {
    log(`warning: no .env.local here or in ${source}. Clerk runs keyless and DB routes fail without DATABASE_URL.`);
  }
}

function installDeps() {
  const hash = createHash("sha256");
  for (const f of ["package.json", "package-lock.json"]) {
    const p = path.join(root, f);
    if (existsSync(p)) hash.update(readFileSync(p));
  }
  const digest = hash.digest("hex");
  const stamp = path.join(root, "node_modules", ".deps-hash");
  if (existsSync(stamp) && readFileSync(stamp, "utf8").trim() === digest) return;

  log(existsSync(path.join(root, "node_modules")) ? "dependencies changed, running npm ci" : "no node_modules, running npm ci");
  // Through a shell so Windows resolves npm.cmd; the command strings are constants.
  const run = (cmd) => spawnSync(cmd, { cwd: root, stdio: "inherit", shell: true }).status;
  if (run("npm ci --no-audit --no-fund") !== 0) {
    log("npm ci failed (lockfile out of sync?), falling back to npm install");
    if (run("npm install --no-audit --no-fund") !== 0) process.exit(1);
  }
  writeFileSync(stamp, digest);
}

copyEnvFiles();
installDeps();
