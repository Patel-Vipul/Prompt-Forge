import { Prisma } from "@/lib/generated/prisma/client";
import { inngest } from "./client";
import { Sandbox } from "@e2b/code-interpreter";
import { MessageRole, MessageType } from "@/lib/generated/prisma/client";

import {
  createAgent,
  createNetwork,
  createState,
  createTool,
  gemini,
} from "@inngest/agent-kit";

import { FRAGMENT_TITLE_PROMPT, PROMPT, RESPONSE_PROMPT } from "@/lib/prompt";
import z, { file } from "zod";
import prisma from "@/lib/prisma";
import { stderr, stdout } from "process";
import { agentOutputText, connectSandbox, lastAssistantTextMessageContent } from "./utils";

export interface CodeAgentState {
  sandBoxId: string;
  summary: string;
  files: Record<string, string>;
}

const TEMPLATE_ID = "32evfsg5ukcajvrbdq8z"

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
          },
          orderBy: {
            createdAt: "desc",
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
      { sandBoxId: sandboxId, summary: "", files: {} },
      {
        messages: previousMessage,
      },
    );

    const geminiModel = gemini({
      model: "gemini-2.5-flash",
      step,
      apiKey: process.env.GEMINI_API_KEY,
      defaultParameters: {
        generationConfig: {
          temperature: 0,
          maxOutputTokens: 8192,
          thinkingConfig: {
            thinkingBudget: 0,
          },
        },
      },
    } as Parameters<typeof gemini>[0]);

    const codeAgent = createAgent({
      name: "code-agent",
      description: "An expert coding agent",
      system: PROMPT,
      model: gemini({ model: "gemini-2.5-flash" }),
      tools: [
        createTool({
          name: "terminal",
          description: "Use the terminal to run commands",
          parameters: z.object({
            command: z.string(),
          }),
          handler: async ({ command }, { step }) => {
            return await step?.run("terminal", async () => {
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
          name : "createOrUpdateFiles",
          description : "Create or Update in the sandbox",
          parameters : z.object({
            files : z.array(
              z.object({
                path : z.string(),
                content : z.string()
              })
            )
          }),

          handler : async({files},{step, network}) => {
            const newFiles = await step?.run("createOrUpdateFiles", async() => {
              try {
                const updatedFiles = network.state.data.files || {} ;
                const sandbox = await Sandbox.connect(sandboxId)

                for (const file of files) {
                  await sandbox.files.write(file.path, file.content);
                  updatedFiles[file.path] = file.content
                }

                return updatedFiles
              } catch (error) {
                return "Error" + error
              }
            });

            if(typeof newFiles === "object"){
              network.state.data.files = newFiles
            }
          }
        }),
        
        createTool({
          name : "readfiles",
          description : "Read files in the sandbox",

          parameters : z.object({
            files : z.array(z.string())
          }),

          handler : async({files}, {step}) => {
            return await step?.run("readfiles", async () => {
              try {
                const sandbox = await Sandbox.connect(sandboxId);

                const contents :any = []

                for (const file of files) {
                  const content = await sandbox.files.read(file);
                contents.push({
                  path : file,
                  content
                })
                }

                return JSON.stringify(contents)
              } catch (error) {
                return "Error" + error
              }
            })
          }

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
      router: async({ network }) => {
        const summary = network.state.data.summary;

        if(summary){
          return;
        }

        return codeAgent;
      }

    });

    const result = await network.run(event.data.value, { state });
    
    const { summary, files } = result.state.data;

    const makeTextAgent = (name: string, system: string) => createAgent({ name, system, model: geminiModel });

    const fragmentTitleGenerator = makeTextAgent("fragment-title-generator", FRAGMENT_TITLE_PROMPT);
    const responseGenerator = makeTextAgent("response-generator", RESPONSE_PROMPT);

    const [{ output: fragmentTitleOutput }, { output: responseOutput }] = await Promise.all([
      fragmentTitleGenerator.run(summary, { step }),
      responseGenerator.run(summary, { step })
    ]);

    const fragmentTitle = agentOutputText(fragmentTitleOutput, "Untitled");
    const responseText = agentOutputText(responseOutput, "Here you go");


    const isError =
      !result.state.data.summary ||
      Object.keys(result.state.data.files || {}).length === 0;


    const sandboxUrl = await step.run("get-sandbox-url", async () => {
      const sandbox = await connectSandbox(sandboxId);
      return `http://${sandbox.getHost(3000)}`
    });

    await step.run("save-result", async () => {
      if (isError) {
        return prisma.message.create({
          data: {
            projectId: event.data.projectId,
            content: "Something went wrong. Please try again",
            role: MessageRole.ASSISTANT,
            type: MessageType.ERROR,
          },


        })
      };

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
              files
            }
          }
        }
      })
    });

    return {
      url: sandboxUrl, title: fragmentTitle, files, summary
    }
  }

)