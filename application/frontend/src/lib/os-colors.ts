// The color of an operating system, for its badge on the dashboard. Takes
// an ID of /etc/os-release ("arch") or of libosinfo
// ("http://archlinux.org/archlinux/rolling"). Until there are real logos,
// the color tells the systems apart.
const colors: [RegExp, string][] = [
  [/archlinux|^arch$/, '#1793d1'],
  [/microsoft\.com|^win/, '#0078d4'],
  [/ubuntu/, '#e95420'],
  [/debian/, '#a81d33'],
  [/fedora/, '#51a2da'],
  [/alpinelinux|^alpine$/, '#0d597f'],
  [/kali/, '#367bf0'],
  [/opensuse|suse/, '#73ba25'],
  [/redhat|^rhel$|centos/, '#ee0000'],
  [/rocky/, '#10b981'],
  [/almalinux|^almalinux$/, '#0f4266'],
  [/nixos/, '#7ebae4'],
  [/freebsd/, '#ab2b28'],
  [/manjaro/, '#35bf5c'],
  [/cachyos/, '#1bb7a4'],
  [/endeavouros/, '#7f3fbf'],
  [/garuda/, '#c13ec1'],
  [/linuxmint|^linuxmint$/, '#86be43'],
  [/home-?assistant|haos/, '#18bcf2'],
];

export const UNKNOWN_OS_COLOR = '#64748b';

export function osColor(id: string | null | undefined) {
  const key = (id ?? '').toLowerCase();
  return colors.find(([pattern]) => pattern.test(key))?.[1] ?? UNKNOWN_OS_COLOR;
}
