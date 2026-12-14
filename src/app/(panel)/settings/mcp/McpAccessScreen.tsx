"use client";

import { ResultFocus } from "@/ui/a11y/ResultFocus";
import { McpAccessTemplate, type McpAccessTemplateProps } from "@/ui/templates/settings/McpAccessTemplate";
import { useFormAction } from "@/ui/templates/use-form-action";

import { useAttempts } from "../../_attempts";
import { mcpExamples } from "./_examples";
import type { McpAccessState } from "./actions";

type Props = Omit<McpAccessTemplateProps, "actions" | "created" | "createForm" | "notice" | "examples" | "formKey"> & {
  create: (formData: FormData) => Promise<McpAccessState>;
  revoke: (tokenId: string) => Promise<McpAccessState>;
};

export function McpAccessScreen({ create, revoke, ...template }: Props) {
  // The actions are not given the previous result: it can hold the new token, which must not travel back.
  const [state, run] = useFormAction((_previous: McpAccessState, action: () => Promise<McpAccessState>) => action(), {});
  // A fresh mount of the create form after each result, with what it carries.
  const [attempt] = useAttempts(state);
  return (
    <ResultFocus result={state}>
      <McpAccessTemplate
        {...template}
        formKey={attempt}
        examples={mcpExamples(template.endpoint, state.created?.token)}
        created={state.created}
        createForm={state.createForm}
        notice={state.notice}
        actions={{
          create: (formData) => run(() => create(formData)),
          revoke: (tokenId) => () => run(() => revoke(tokenId)),
        }}
      />
    </ResultFocus>
  );
}
