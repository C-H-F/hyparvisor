# hyparvisor-feature-kernel-modules-hook

This is a copy of the kernel-modules-hook package available in the AUR.

## Source

https://github.com/VannTen/kernel-modules-hook/tree/master

Commit 2c3c9153cb532a4e1ef9ec80b3e73ebad04ce991

## License

Everything in this folder is provided under the GPLv3 License.
For more information see the LICENSE file.

## Changes to the original source

- .SRCINFO is removed.
- .gitignore is removed.
- PKGBUILD is changed to allow building this package locally.
  - Remove URL
  - Skip signature check
  - Add conflicts and provides for the original kernel-modules-hook package.
  - add options=('!debug' '!strip')
