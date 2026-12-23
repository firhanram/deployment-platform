export interface Repository {
  fullName: string;
  defaultBranch: string;
  private: boolean;
  pushedAt: string | null;
}

export const repositoryName = (fullName: string) =>
  fullName.split("/").pop() ?? fullName;

export function filterRepositories(
  repositories: Repository[],
  search: string,
): Repository[] {
  const term = search.trim().toLowerCase();
  return repositories.filter((repository) =>
    repository.fullName.toLowerCase().includes(term),
  );
}
