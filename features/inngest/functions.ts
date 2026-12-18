import { inngest } from "./client";
import { Sandbox } from "@e2b/code-interpreter";
import { MessageRole, MessageType } from "@/lib/generated/prisma/enums";

import {
  createAgent,
  createNetwork,
  createState,
  createTool,
  gemini,
} from "@inngest/agent-kit";

import { FRAGMENT_TITLE_PROMPT, PROMPT, RESPONSE_PROMPT } from "@/lib/prompt";
import z from "zod";
import prisma from "@/lib/prisma";
import {
  agentOutputText,
  connectSandbox,
  lastAssistantTextMessageContent,
} from "./utils";

export interface CodeAgentState {
  sandboxId: string;
  summary: string;
  files: Record<string, string>;
}

const TEMPLATE_ID = "32evfsg5ukcajvrbdq8z";

export const processTask = inngest.createFunction(
  { id: "process-task", triggers: { event: "app/task.created" } },
  async ({ event, step }) => {
    const result = await step.run("handle-task", async () => {
      return { processed: true, id: event.data.id };
    });

    await step.sleep("pause", "1s");

    return { message: `Task ${event.data.id} complete`, result };
  },
);

export const codeAgentFunction = inngest.createFunction(
  { id: "code-agent", triggers: { event: "code-agent/run" } },

  async ({ event, step }) => {
    const sandboxId = await step.run("get-sandbox-id", async () => {
      const sandbox = await Sandbox.create({
        template: TEMPLATE_ID,
      });

      return sandbox.sandboxId;
    });

    const previousMessage = await step.run(
      "get-previous-messages",
      async () => {
        const messages = await prisma.message.findMany({
          where: {
            projectId: event.data.projectId,
            ...(event.data.messageId ?
              { NOT: { id: event.data.messageId } }
            : {}),
          },
          orderBy: {
            createdAt: "asc",
          },
        });

        return messages.map((message) => ({
          type: "text" as const,
          role:
            message.role === MessageRole.ASSISTANT ?
              ("assistant" as const)
            : ("user" as const),
          content: message.content,
        }));
      },
    );

    const state = createState<CodeAgentState>(
      { sandboxId, summary: "", files: {} },
      {
        messages: previousMessage,
      },
    );

    const geminiModel = gemini({
      model: "gemini-3.6-flash",
      step,
      apiKey: process.env.GEMINI_API_KEY,
      defaultParameters: {
        generationConfig: {
          temperature: 0,
          maxOutputTokens: 8192,
          thinkingConfig: {
            thinkingLevel: "MEDIUM",
          },
        },
      },
    } as Parameters<typeof gemini>[0]);

    let toolCallIndex = 0;
    const nextToolStepId = (toolName: string) =>
      `${toolName}-${++toolCallIndex}`;

    const codeAgent = createAgent({
      name: "code-agent",
      description: "An expert coding agent",
      system: PROMPT,
      model: geminiModel,
      tools: [
        createTool({
          name: "terminal",
          description: "Use the terminal to run commands",
          parameters: z.object({
            command: z.string(),
          }),
          handler: async ({ command }, { step }) => {
            return await step?.run(nextToolStepId("terminal"), async () => {
              const buffers = {
                stdout: "",
                stderr: "",
              };

              try {
                const sandbox = await Sandbox.connect(sandboxId);

                const result = await sandbox.commands.run(command, {
                  onStdout: (data) => {
                    buffers.stdout += data;
                  },

                  onStderr: (data) => {
                    buffers.stderr += data;
                  },
                });

                return result.stdout;
              } catch (error) {
                console.log(
                  `Command failed: ${error} \n stdout: ${buffers.stdout}\n stderr: ${buffers.stderr}`,
                );
                return `Command failed: ${error} \n stdout: ${buffers.stdout}\n stderr: ${buffers.stderr}`;
              }
            });
          },
        }),

        createTool({
          name: "createOrUpdateFile",
          description: "Create or Update in the sandbox",
          parameters: z.object({
            path: z.string(),
            content: z.string(),
          }),

          handler: async ({ path, content }, { step, network }) => {
            const newFiles = await step?.run(
              nextToolStepId("createOrUpdateFile"),
              async () => {
                const updatedFiles = { ...(network.state.data.files || {}) };
                const sandbox = await Sandbox.connect(sandboxId);

                await sandbox.files.write(path, content);
                updatedFiles[path] = content;

                return updatedFiles;
              },
            );

            if (newFiles && typeof newFiles === "object") {
              network.state.data.files = newFiles;
              return `Updated ${path}`;
            }

            return `Failed to update ${path}`;
          },
        }),

        createTool({
          name: "readFiles",
          description: "Read files in the sandbox",

          parameters: z.object({
            files: z.array(z.string()),
          }),

          handler: async ({ files }, { step }) => {
            return await step?.run(nextToolStepId("readFiles"), async () => {
              try {
                const sandbox = await Sandbox.connect(sandboxId);

                const contents: any = [];

                for (const file of files) {
                  const content = await sandbox.files.read(file);
                  contents.push({
                    path: file,
                    content,
                  });
                }

                return JSON.stringify(contents);
              } catch (error) {
                return "Error" + error;
              }
            });
          },
        }),
      ],

      lifecycle: {
        onResponse: async ({ result, network }) => {
          console.log(result);
          const lastAssistantMessageText =
            lastAssistantTextMessageContent(result);

          if (lastAssistantMessageText && network) {
            if (lastAssistantMessageText.includes("<task_summary>")) {
              network.state.data.summary = lastAssistantMessageText;
            }
          }

          return result;
        },
      },
    });

    const network = createNetwork({
      name: "code-agent-network",
      agents: [codeAgent],
      maxIter: 15,
      router: async ({ network }) => {
        const summary = network.state.data.summary;

        if (summary) {
          return;
        }

        return codeAgent;
      },
    });

    const result = await network.run(event.data.value, { state });

    const { summary, files } = result.state.data;

    const makeTextAgent = (name: string, system: string) =>
      createAgent({ name, system, model: geminiModel });

    const fragmentTitleGenerator = makeTextAgent(
      "fragment-title-generator",
      FRAGMENT_TITLE_PROMPT,
    );
    const responseGenerator = makeTextAgent(
      "response-generator",
      RESPONSE_PROMPT,
    );

    // const [{ output: fragmentTitleOutput }, { output: responseOutput }] =
    //   await Promise.all([
    //     fragmentTitleGenerator.run(summary, { step }),
    //     responseGenerator.run(summary, { step }),
    //   ]);

    const { output: fragmentTitleOutput } = await fragmentTitleGenerator.run(
      summary,
      { step },
    );

    const { output: responseOutput } = await responseGenerator.run(summary, {
      step,
    });

    const fragmentTitle = agentOutputText(fragmentTitleOutput, "Untitled");
    const responseText = agentOutputText(responseOutput, "Here you go");

    const isError =
      !result.state.data.summary ||
      Object.keys(result.state.data.files || {}).length === 0;

    if (isError) {
      await step.run("save-error", async () => {
        return prisma.message.create({
          data: {
            projectId: event.data.projectId,
            content: "Something went wrong. Please try again",
            role: MessageRole.ASSISTANT,
            type: MessageType.ERROR,
          },
        });
      });

      return { error: true, summary };
    }

    const sandboxUrl = await step.run("get-sandbox-url", async () => {
      const sandbox = await connectSandbox(sandboxId);
      return `http://${sandbox.getHost(3000)}`;
    });

    await step.run("save-result", async () => {
      return prisma.message.create({
        data: {
          projectId: event.data.projectId,
          content: responseText,
          role: MessageRole.ASSISTANT,
          type: MessageType.RESULT,
          fragments: {
            create: {
              sandboxUrl,
              title: fragmentTitle,
              files,
            },
          },
        },
      });
    });

    return {
      url: sandboxUrl,
      title: fragmentTitle,
      files,
      summary,
    };
  },
);
