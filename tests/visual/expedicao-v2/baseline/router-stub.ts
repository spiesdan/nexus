export function useRouter() {
  return {
    push: () => undefined,
    replace: () => undefined,
    refresh: () => undefined,
    back: () => undefined,
    forward: () => undefined,
    prefetch: () => undefined,
  };
}

export function usePathname() {
  return "/app/expedicao";
}

export function useSearchParams() {
  return new URLSearchParams();
}
