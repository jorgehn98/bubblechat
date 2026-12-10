"use client";

import { useActionState } from "react";

import { McpAccessTemplate, type McpAccessTemplateProps } from "@/ui/templates/settings/McpAccessTemplate";

import { useAttempts } from "../../_attempts";
import { mcpExamples } from "./_examples";
import type { McpAccessState } from "./actions";

type Props = Omit<McpAccessTemplateProps, "actions" | "created" | "createForm" | "notice" | "examples"> & {
  create: (formData: FormData) => Promise<McpAccessState>;
  revoke: (tokenId: string) => Promise<McpAccessState>;
};

export function McpAccessScreen({ create, revoke, ...template }: Props) {
  // The actions are not given the previous result: it can hold the new token, which must not travel back.
  const [state, run] = useActionState((_previous: McpAccessState, action: () => Promise<McpAccessState>) => action(), {});
  // A fresh mount after each result, with what it carries.
  const [attempt] = useAttempts(state);
  return (
    <McpAccessTemplate
      key={attempt}
      {...template}
      examples={mcpExamples(template.endpoint, state.created?.token)}
      created={state.created}
      createForm={state.createForm}
      notice={state.notice}
      actions={{
        create: (formData) => run(() => create(formData)),
        revoke: (tokenId) => () => run(() => revoke(tokenId)),
      }}
    />
  );
}
