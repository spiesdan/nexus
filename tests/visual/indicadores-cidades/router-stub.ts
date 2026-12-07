export function usePathname() {
  return "/app/indicadores";
}
export function useRouter() {
  return { push: () => undefined, refresh: () => undefined };
}
export function useSearchParams() {
  return new URLSearchParams(typeof location === "undefined" ? "" : location.search);
}
export function useParams() {
  return {};
}
