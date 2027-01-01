/** Server settings that every turn start passes along. */
export interface TurnLaunchConfig {
  readonly authToken: string;
  readonly skillsRoot?: string | undefined;
  readonly personalSkillsDir?: string | undefined;
}

export const turnLaunchConfig = ({
  authToken,
  skillsRoot,
  personalSkillsDir,
}: TurnLaunchConfig): TurnLaunchConfig => ({ authToken, skillsRoot, personalSkillsDir });
