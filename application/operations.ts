import { $ } from "bun";
import { readdir } from "fs/promises";
import { networkInterfaces } from "os";
import { join } from "path";

const task = process.argv[2];

const pkg = await Bun.file("./package.json").json();
const projects: string[] = Array.isArray(pkg.workspaces) ? pkg.workspaces : [];

if (projects.length === 0) {
  console.error("❌ No workspaces found in package.json!");
  process.exit(1);
}

switch (task) {
  case "serve":
    const srv = Bun.serve({
      port: 3000,
      async fetch(req) {
        const url = new URL(req.url);
        const currentDir = import.meta.dir;
        const systemDir = join(currentDir, "system");
        if (url.pathname === "/") {
          const files = await readdir(systemDir);
          return new Response(
            `
            <!doctype html>
            <html lang="en">
              <head><title>Index of /</title></head>
              <body>
                <h1>Index of /</h1>
                <ul>
                  <li><a href="/setup.sh">setup.sh</a></li>
                ${files
                  .filter((x) => x.endsWith(".pkg.tar.zst"))
                  .map(
                    (x) => `
                  <li><a href="/${x}">${x}</a></li>
                `,
                  )}
                </ul>
              </body>
              </html>
          `,
            { status: 200, headers: { "Content-Type": "text/html" } },
          );
        }

        const filePath =
          url.pathname === "/setup.sh"
            ? join(currentDir, "..", "setup.sh")
            : join(systemDir, url.pathname);

        console.log(filePath);
        const file = Bun.file(filePath);

        if (
          (url.pathname === "/setup.sh" ||
            url.pathname.endsWith(".pkg.tar.zst")) &&
          (await file.exists())
        ) {
          console.log(`📤 Serving: ${url.pathname} (${file.size} bytes)`);
          return new Response(file);
        }

        console.log(`❌ 404: ${url.pathname}`);
        return new Response("Not Found", { status: 404 });
      },
    });
    console.log(`🌐 Serving at ${srv.protocol}://${srv.hostname}:${srv.port}`);

    for (const v of Object.values(networkInterfaces())) {
      if (!v) continue;
      for (const iface of v)
        if (!iface.internal) {
          if (iface.family === "IPv4")
            console.log(`  - ${srv.protocol}://${iface.address}:${srv.port}`);
          if (iface.family === "IPv6")
            console.log(`  - ${srv.protocol}://[${iface.address}]:${srv.port}`);
        }
    }
    break;
  case "deploy":
    try {
      await $`bun run clean`;
      await $`bun run build`;
      await $`mkdir -p _dist/html_root`;
      await $`cp -R backend/_dist/. _dist/`;
      await $`cp -R frontend/_dist/. _dist/html_root/`;
    } catch {
      console.error("Deploy task failed.");
      process.exit(1);
    }
    break;
  case "clean":
    await $`rm -rf _dist`;
    // Cleanup stuff from makepkg in system folder too.
    await $`rm -rf system/pkg`;
    await $`rm -rf system/src`;
    await $`rm -rf system/hyparvisor`;
    await $`find system -name "hyparvisor-*.pkg.tar.zst" -delete`;
  // no break. Call clean for all workspaces too.
  default:
    let success = true;
    const promises = projects.map(async (dir) => {
      try {
        await $`bun run ${task}`.cwd("./" + dir);
        // console.log(dir, x.stdout);
      } catch (ex: any) {
        success = false;
        if (ex.stdout && ex.stdout.length > 0)
          console.log(
            dir,
            "\n  " + ex.stdout.toString().replace(/\n/g, "\n  "),
          );
        if (ex.stderr && ex.stderr.length > 0)
          console.error(
            dir,
            "\n  " + ex.stderr.toString().replace(/\n/g, "\n  "),
          );
      }
    });
    await Promise.all(promises);
    if (!success) process.exit(1);

    break;
}
