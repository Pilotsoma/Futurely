declare module 'proxy-from-env' {
  /** Proxy URL for `url` from HTTP(S)_PROXY / ALL_PROXY, honouring NO_PROXY; '' when none applies. */
  export function getProxyForUrl(url: string | URL): string
}
