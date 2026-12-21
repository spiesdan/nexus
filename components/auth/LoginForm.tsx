"use client";

import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import { useT } from "@/hooks/i18n/useT";
import { loginSchema, type LoginInput } from "@/lib/auth/schemas";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Field,
  FormErrorSummary,
  focusFirstInvalidField,
  type FormErrorItem,
} from "@/components/ui/field";
import { signInWithPassword } from "@/app/actions/auth/signInWithPassword";

export function LoginForm({ next }: { next?: string }) {
  const t = useT();
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [serverError, setServerError] = useState<string | null>(null);
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: "", password: "" },
  });

  // D1-11: depois do submit inválido e do re-render com aria-invalid, o foco
  // vai ao primeiro campo inválido (não fica no botão “Entrar”).
  useEffect(() => {
    if (!submitAttempted) return;
    focusFirstInvalidField(formRef.current);
  }, [submitAttempted, errors.email, errors.password]);

  const onSubmit = (values: LoginInput) => {
    setServerError(null);
    startTransition(async () => {
      // Server Action redirects on success — no return value reaches here.
      // On failure, an error discriminator is returned and rendered inline.
      const res = await signInWithPassword(values, next);
      if (!res) {
        // Should be unreachable (redirect throws), but guard anyway.
        router.replace(next || "/app/inbox");
        return;
      }
      if (res.error === "mfa_required") {
        const params = new URLSearchParams();
        if (next) params.set("next", next);
        if (res.challengeId) params.set("factor", res.challengeId);
        router.replace(`/login/mfa${params.toString() ? `?${params}` : ""}`);
        return;
      }
      if (res.error === "invalid_credentials") {
        setServerError(t("Email ou senha incorretos."));
      } else if (res.error === "rate_limited") {
        setServerError(t("Muitas tentativas. Aguarde alguns minutos."));
      } else if (res.error === "validation_error") {
        setServerError(t("Dados inválidos. Confira os campos."));
      } else {
        setServerError(t("Erro inesperado. Tente novamente."));
      }
    });
  };

  const errosDoResumo: FormErrorItem[] = [
    ...(errors.email
      ? [{ id: "email", label: "Email", message: t(errors.email.message ?? "") }]
      : []),
    ...(errors.password
      ? [{ id: "password", label: t("Senha"), message: t(errors.password.message ?? "") }]
      : []),
  ];

  return (
    <form
      ref={formRef}
      method="post"
      onSubmit={handleSubmit(onSubmit, () => setSubmitAttempted(true))}
      className="space-y-4"
      noValidate
    >
      {submitAttempted && errosDoResumo.length > 0 ? (
        <FormErrorSummary errors={errosDoResumo} title={t("Confira os campos destacados")} />
      ) : null}
      <Field id="email" label="Email" required error={errors.email ? t(errors.email.message ?? "") : undefined}>
        {(control) => (
          <Input
            type="email"
            autoComplete="email"
            autoFocus
            {...register("email")}
            {...control}
          />
        )}
      </Field>
      <Field
        id="password"
        label={t("Senha")}
        required
        error={errors.password ? t(errors.password.message ?? "") : undefined}
      >
        {(control) => (
          <Input
            type="password"
            autoComplete="current-password"
            {...register("password")}
            {...control}
          />
        )}
      </Field>
      {serverError && (
        <div
          className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
          role="alert"
        >
          {serverError}
        </div>
      )}
      <Button type="submit" className="w-full" disabled={isPending} loading={isPending}>
        {isPending ? t("Entrando...") : t("Entrar")}
      </Button>
    </form>
  );
}
