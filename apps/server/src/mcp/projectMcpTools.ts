import { environmentId } from "./toolSchema.ts";
import {
  type AddCloudProjectRequest,
  type AddCloudProjectResult,
  type CreateProjectInput,
  EnvironmentChoice,
  parseRepoInput,
  type Project,
  WorkspacePath,
} from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import type { McpSessionContext } from "./McpSessionRegistry.ts";
import type { McpToolDefinition } from "./mcpToolDefs.ts";

const LocalPath = WorkspacePath.check(
  Schema.isPattern(/^(?!.*(?:^|[\\/])\.\.(?:[\\/]|$))/, {
    message: "Folder paths can't contain “..”.",
  }),
);

const FolderSource = Schema.Struct({
  kind: Schema.Literal("folder"),
  path: LocalPath,
  createIfMissing: Schema.optionalKey(Schema.Boolean),
  environmentId: Schema.optionalKey(EnvironmentChoice),
});

const GitSource = Schema.Struct({
  kind: Schema.Literal("git"),
  repoUrl: Schema.String.check(Schema.isPattern(/\S/), Schema.isMaxLength(2048)),
  destinationDir: Schema.optionalKey(LocalPath),
});

export const ProjectCreateArgs = Schema.Struct({
  environmentId: Schema.optionalKey(EnvironmentChoice),
  source: Schema.Union([FolderSource, GitSource]),
});

export type ProjectCreateArgs = typeof ProjectCreateArgs.Type;

const decodeCreateArgs = Schema.decodeUnknownSync(ProjectCreateArgs, {
  onExcessProperty: "error",
});

export const PROJECT_MCP_TOOLS: ReadonlyArray<McpToolDefinition> = [
  {
    name: "scuttle_project_create",
    title: "Create Project",
    description:
      "Only when the user asks to add a project, add one from a local folder, local Git checkout, or Git clone. `source` is either { kind: 'folder', path, createIfMissing?, environmentId? } or { kind: 'git', repoUrl, destinationDir? }. Folder paths are absolute or ~/ paths; pass createIfMissing: true only to create a new empty folder, and environmentId only for an existing folder on a linked machine. Git accepts an HTTPS or SSH URL or GitHub owner/repo, clones locally with no cloud sync or links an existing matching clone, and never overwrites a non-empty folder. Returns projectId for scuttle_thread_launch, plus name, path, isGitRepo, defaultBranch, and for Git the action, repoUrl, and synced. This tool only adds the project; it does not change your thread or start a turn.",
    inputSchema: {
      type: "object",
      properties: {
        environmentId,
        source: {
          description: "Where the project comes from.",
          oneOf: [
            {
              type: "object",
              properties: {
                kind: { const: "folder" },
                path: {
                  type: "string",
                  minLength: 1,
                  maxLength: 1024,
                  description:
                    "Absolute path or ~/ path to an existing folder or local Git checkout.",
                },
                createIfMissing: {
                  type: "boolean",
                  description: "Create a new empty folder at `path` when it does not exist yet.",
                },
                environmentId: {
                  type: ["string", "null"],
                  minLength: 1,
                  maxLength: 64,
                  description:
                    "A linked machine from scuttle_environment_links for an existing folder there.",
                },
              },
              required: ["kind", "path"],
              additionalProperties: false,
            },
            {
              type: "object",
              properties: {
                kind: { const: "git" },
                repoUrl: {
                  type: "string",
                  minLength: 1,
                  maxLength: 2048,
                  description:
                    "Git remote URL (https://, ssh://, or git@host:owner/repo) or GitHub owner/repo.",
                },
                destinationDir: {
                  type: "string",
                  minLength: 1,
                  maxLength: 1024,
                  description:
                    "Optional clone folder, absolute or ~/. Defaults beside existing projects or ~/Projects/<name>.",
                },
              },
              required: ["kind", "repoUrl"],
              additionalProperties: false,
            },
          ],
        },
      },
      required: ["source"],
      additionalProperties: false,
    },
  },
  {
    name: "scuttle_project_list",
    title: "List Projects",
    description:
      'List all registered projects with projectId, name, path, isGitRepo, defaultBranch, isScratch, folderMissing, and environment binding when on a linked machine. Use it to inspect existing projects before calling scuttle_agent_create or scuttle_thread_launch. Scratch "No project" projects are hidden unless includeScratch: true. Omit environmentId for projects on every machine, pass null for this machine only, or pass an environmentId from scuttle_environment_links for that linked machine.',
    inputSchema: {
      type: "object",
      properties: {
        includeScratch: {
          type: "boolean",
          default: false,
          description: 'Include the scratch "No project" project.',
        },
        environmentId: {
          type: ["string", "null"],
          minLength: 1,
          maxLength: 64,
          description:
            "Omit for projects on every machine, null for this machine only, or an environmentId from scuttle_environment_links for that linked machine.",
        },
      },
      required: [],
      additionalProperties: false,
    },
  },
];

export const PROJECT_MCP_TOOL_NAMES = PROJECT_MCP_TOOLS.map((tool) => tool.name);

export interface ProjectMcpDeps {
  readonly createProject: (input: CreateProjectInput) => Promise<Project>;
  readonly addGitProject: (input: AddCloudProjectRequest) => Promise<AddCloudProjectResult>;
  readonly listProjects: () => Promise<ReadonlyArray<Project>>;
}

const projectFields = (project: Project) => ({
  projectId: project.id,
  name: project.name,
  path: project.path,
  isGitRepo: project.isGitRepo,
  defaultBranch: project.defaultBranch,
  ...(project.environment === undefined ? {} : { environment: project.environment }),
});

const projectListFields = (project: Project) => ({
  ...projectFields(project),
  isScratch: project.isScratch,
  folderMissing: project.folderMissing === true,
});

const ProjectListArgs = Schema.Struct({
  includeScratch: Schema.optionalKey(Schema.Boolean),
  environmentId: Schema.optionalKey(EnvironmentChoice),
});

const decodeListArgs = Schema.decodeUnknownSync(ProjectListArgs, {
  onExcessProperty: "error",
});

const listProjects = async (args: Record<string, unknown>, deps: ProjectMcpDeps) => {
  const parsed = decodeListArgs(args);
  const all = await deps.listProjects();
  const projects = all.filter((project) => {
    if (parsed.includeScratch !== true && project.isScratch) return false;
    if (parsed.environmentId === undefined) return true;
    if (parsed.environmentId === null) return project.environment === undefined;
    return project.environment?.id === parsed.environmentId;
  });
  return { projects: projects.map(projectListFields) };
};

export const dispatchProjectMcpTool = async (
  name: string,
  args: Record<string, unknown>,
  session: McpSessionContext,
  deps: ProjectMcpDeps,
): Promise<unknown> => {
  if (name === "scuttle_project_list") return listProjects(args, deps);
  if (name !== "scuttle_project_create") {
    throw new Error(`Unknown project MCP tool "${name}".`);
  }
  if (session.delegationId !== undefined) {
    throw new Error(
      "A delegated worker cannot create projects. Ask the parent thread or the user to create it.",
    );
  }

  const { source } = decodeCreateArgs(args);
  switch (source.kind) {
    case "folder": {
      if (source.createIfMissing === true && source.environmentId != null) {
        throw new Error(
          "`createIfMissing` works only on this machine. Pick an existing folder on the linked environment.",
        );
      }
      const project = await deps.createProject({
        path: source.path,
        ...(source.createIfMissing === true ? { createIfMissing: true } : {}),
        ...(source.environmentId == null ? {} : { environmentId: source.environmentId }),
      });
      return { source: "folder" as const, ...projectFields(project) };
    }
    case "git": {
      const parsed = parseRepoInput(source.repoUrl);
      if (!parsed.ok) throw new Error(parsed.reason);
      const result = await deps.addGitProject({
        repoUrl: parsed.remote.url,
        install: true,
        sync: false,
        ...(source.destinationDir === undefined ? {} : { destinationDir: source.destinationDir }),
      });
      if (result.kind !== "installed") {
        throw new Error("Scuttle did not install the Git project.");
      }
      return {
        source: "git" as const,
        ...projectFields(result.project),
        action: result.action,
        repoUrl: result.cloudProject.repoUrl,
        ...(result.cloudProject.githubRepo === null
          ? {}
          : { githubRepo: result.cloudProject.githubRepo }),
        synced: result.synced,
      };
    }
  }
};
