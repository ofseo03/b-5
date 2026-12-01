import type { ReactNode } from "react";
import { useRouter } from "../lib/router";
import { IconButton } from "./ui/Button";

interface Props {
  title: ReactNode;
  back?: string | boolean;
  right?: ReactNode;
}

export function PageHeader({ title, back, right }: Props) {
  const router = useRouter();
  return (
    <header className="page-header">
      {back ? (
        <IconButton label="뒤로" onClick={() => router.back(typeof back === "string" ? back : "/")}>
          ←
        </IconButton>
      ) : null}
      <h1 className="page-header__title">{title}</h1>
      {right}
    </header>
  );
}
