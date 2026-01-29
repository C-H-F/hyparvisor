import { $ } from "bun";

const task = process.argv[2];

const pkg = await Bun.file("./package.json").json();
const projects: string[] = Array.isArray(pkg.workspaces) ? pkg.workspaces : [];

if (projects.length === 0) {
  console.error("❌ No workspaces found in package.json!");
  process.exit(1);
}

switch (task) {
  case "deploy":
    await $`bun run clean`;
    await $`bun run build`;
    await $`mkdir -p _dist/html_root`;
    await $`cp -R backend/_dist/. _dist/`;
    await $`cp -R frontend/_dist/. _dist/html_root/`;
    break;
  case "clean":
    await $`rm -rf _dist`;
  default:
    await Promise.all(
      projects.map((dir) => $`bun run ${task}`.cwd("./" + dir)),
    );
    break;
}
