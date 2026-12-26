import * as React from "react";

/**
 * `next/link` de mentira para a bancada visual — o componente real continua o
 * mesmo, só a navegação do Next não existe fora do runtime dele.
 */
export default function Link({
  href,
  children,
  ...props
}: React.PropsWithChildren<{ href: string } & Record<string, unknown>>) {
  return (
    <a href={typeof href === "string" ? href : "#"} {...props}>
      {children}
    </a>
  );
}
