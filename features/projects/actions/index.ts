"use server"

import { getCurrentUser } from "@/features/auth/actions";
import { MessageRole, MessageType } from "@/lib/generated/prisma/enums";
import prisma from "@/lib/prisma";
import { generateSlug } from "random-word-slugs";

export async function createProject(value: string) {
  const user = await getCurrentUser();

  if (!user) {
    return {
      error: "Unauthorized",
    };
  }

  try {
    const projectName = generateSlug(2, { format: "kebab" });

    const project = await prisma.project.create({
      data: {
        name: projectName,
        userId: user.id,
        messages: {
          create: {
            content: value,
            role: MessageRole.USER,
            type: MessageType.RESULT,
          },
        },
      },
    });

    //TODO: send the project to the inngest

    return project;
  } catch (error) {
    console.error("❌ Error creating project:", error);
    return {
      error: "Failed to create project",
    };
  }
}

export async function getProjects() {
  const user = await getCurrentUser();

  if (!user) {
    return {
      error: "Unauthorized",
    };
  }

  try {
    const projects = await prisma.project.findMany({
      where: {
        userId: user.id,
      },
      orderBy: {
        createdAt: "desc",
      },
    });

    return projects;
  } catch (error) {
    console.error("❌ Error getting projects:", error);
    return {
      error: "Failed to get projects",
    };
  }
}

export async function getProjectById(id: string) {
  const user = await getCurrentUser();

  if (!user) {
    return {
      error: "Unauthorized",
    };
  }

  try {
    const project = await prisma.project.findUnique({
      where: {
        id,
        userId: user.id,
      },
      include: {
        messages: true,
      },
    });

    if (!project) {
      return {
        error: "Project not found",
      };
    }

    return project;
  } catch (error) {
    console.error("❌ Error getting project by id:", error);
    return {
      error: "Failed to get project by id",
    };
  }
}
