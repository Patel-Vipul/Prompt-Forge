"use server"

import { getCurrentUser } from "@/features/auth/actions";
import { inngest } from "@/features/inngest/client";
import { MessageRole, MessageType } from "@/lib/generated/prisma/enums";
import prisma from "@/lib/prisma";

export async function createMessage(value: string, projectId: string) {
  const user = await getCurrentUser();

  if (!user) throw new Error("Unauthorized");

  const project = await prisma.project.findUnique({
    where: {
      id: projectId,
      userId: user.id,
    },
  });

  if (!project) throw new Error("Project not Found");

  const newMessage = await prisma.message.create({
    data: {
      projectId,
      content: value,
      role: MessageRole.USER,
      type: MessageType.RESULT,
    },
  });

  await inngest.send({
    name: "code-agent/run",
    data: {
      value,
      projectId,
      messageId: newMessage.id,
    },
  });

  return newMessage;
}

export async function getMessages(projectId: string) {
  const user = await getCurrentUser();

  if (!user) throw new Error("Unauthorized");

  const project = await prisma.project.findUnique({
    where: {
      id: projectId,
      userId: user.id,
    },
  });

  if (!project) {
    throw new Error("Project not found or unauthorized");
  }

  return prisma.message.findMany({
    where: {
      projectId,
    },
    orderBy: {
      updatedAt: "asc",
    },
    include: {
      fragments: true,
    },
  });
}
