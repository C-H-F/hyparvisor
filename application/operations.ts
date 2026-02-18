import { $ } from "bun";
import { readdir } from "fs/promises";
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
    break;
  case "deploy":
    await $`bun run clean`;
    await $`bun run build`;
    await $`mkdir -p _dist/html_root`;
    await $`cp -R backend/_dist/. _dist/`;
    await $`cp -R frontend/_dist/. _dist/html_root/`;
    break;
  case "clean":
    await $`rm -rf _dist`;
    // Cleanup stuff from makepkg in system folder too.
    await $`rm -rf system/pkg`;
    await $`rm -rf system/src`;
    await $`rm -rf system/hyparvisor`;
    await $`find system -name "hyparvisor-*.pkg.tar.zst" -delete`;
  default:
    await Promise.all(
      projects.map((dir) => $`bun run ${task}`.cwd("./" + dir)),
    );
    break;
}
