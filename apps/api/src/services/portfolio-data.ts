import { prisma } from "../db";
import { HttpError } from "../errors";

export async function loadPortfolio(includeDrafts = false) {
  const [profile, education, experiences, training, skills, projects] =
    await Promise.all([
      prisma.profile.findUnique({ where: { id: 1 } }),
      prisma.education.findMany({
        orderBy: [{ sortOrder: "asc" }, { year: "desc" }],
      }),
      prisma.experience.findMany({ orderBy: { sortOrder: "asc" } }),
      prisma.training.findMany({ orderBy: { sortOrder: "asc" } }),
      prisma.skill.findMany({ orderBy: { sortOrder: "asc" } }),
      prisma.project.findMany({
        where: includeDrafts ? undefined : { published: true },
        orderBy: { sortOrder: "asc" },
        include: {
          media: { orderBy: { sortOrder: "asc" } },
        },
      }),
    ]);

  return { profile, education, experiences, training, skills, projects };
}

export type PortfolioData = Awaited<ReturnType<typeof loadPortfolio>>;

export function requireProfile<T>(profile: T | null): T {
  if (!profile) {
    throw new HttpError(503, "Le contenu du site n’est pas initialisé.");
  }

  return profile;
}
