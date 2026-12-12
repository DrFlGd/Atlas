/**
 * Hosts as a rules file names them for the files of a site: a host name
 * (`pictures.example.org`), or, in `pictures.hosts` and `offline.hosts`
 * only, `*.` and a domain (`*.example.org`), which stands for every host
 * under that domain, however deep, and not for the domain itself (name it
 * too when it is wanted). A star stands for whole labels at the beginning
 * only: never a bare `*`, a star inside a name, or `*.` and a top-level
 * domain or a domain many sites share (`*.org`, `*.co.uk`).
 */

/** A lowercase host name of at least two labels. */
const HOST_NAME =
  /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/u;

/**
 * Second-level labels under which a country's domain gives names to anyone
 * (`co.uk`, `com.au`, `or.jp`…): `*.` and such a domain of two labels
 * would name every site there.
 */
const SHARED_SECOND_LEVELS: ReadonlySet<string> = new Set([
  'ac',
  'biz',
  'co',
  'com',
  'edu',
  'gen',
  'go',
  'gob',
  'gov',
  'gv',
  'info',
  'int',
  'ltd',
  'me',
  'mil',
  'ne',
  'net',
  'nic',
  'nom',
  'or',
  'org',
  'plc',
  'sch',
  'web',
]);

/** The domain `*.` and a domain stands for, or null for a host name. */
export function wildcardDomainOf(text: string): string | null {
  return text.startsWith('*.') ? text.slice(2) : null;
}

/**
 * Why the domain of `*.` and a domain is not one a rules file may name,
 * or null. The domain is already a host name of two labels at least.
 */
export function wildcardDomainProblem(domain: string): string | null {
  const labels = domain.split('.');
  if (labels.length < 2) {
    return 'must name a domain of the site after *., such as *.example.org, never a top-level domain alone';
  }
  const [first, last] = [labels[0]!, labels[labels.length - 1]!];
  if (labels.length === 2 && last.length === 2 && SHARED_SECOND_LEVELS.has(first)) {
    return `names every site under ${domain}: name the site’s own domain after *., such as *.example.${domain}`;
  }
  return null;
}

/**
 * Whether `text` is a host of a file as an importer hands it to the app: a
 * lowercase host name, or `*.` and a domain whose hosts it stands for.
 */
export function isHostOrWildcard(text: string): boolean {
  const domain = wildcardDomainOf(text);
  if (domain === null) return HOST_NAME.test(text);
  return HOST_NAME.test(domain) && wildcardDomainProblem(domain) === null;
}

/**
 * Whether `host` is one of `named`: the same host, with or without `www.`
 * on either side, or a host under a domain named as `*.` and the domain.
 */
export function isNamedHost(host: string, named: readonly string[]): boolean {
  const lower = host.toLowerCase();
  const plain = lower.replace(/^www\./u, '');
  return named.some((one) => {
    const name = one.toLowerCase();
    const domain = wildcardDomainOf(name);
    if (domain !== null) return lower.endsWith(`.${domain}`);
    return name.replace(/^www\./u, '') === plain;
  });
}
