/** Puts the sample estate together: configurations, fields, projects, boards. */
import { buildConfigs, siteFields, siteLinkTypes } from './configs';
import type { BoardModel, Estate } from './model';
import { PERSONAL_BOARDS, PEOPLE_BY_ID } from './people';
import { SAMPLE_PROJECTS } from './projects';

export function buildEstate(): Estate {
  const boards: BoardModel[] = [
    ...SAMPLE_PROJECTS.filter((p) => !p.team).map((p, i): BoardModel => ({ name: `${p.name} board`, type: i % 3 === 0 ? 'kanban' : 'scrum', owner: { project: p.key } })),
    ...PERSONAL_BOARDS.map((b): BoardModel => ({ name: b.name, type: b.type, owner: { person: b.person } })),
  ];
  return {
    configs: buildConfigs(),
    fields: siteFields(),
    linkTypes: siteLinkTypes(),
    projects: structuredClone([...SAMPLE_PROJECTS]),
    people: structuredClone(PEOPLE_BY_ID),
    boards,
    standingFaults: [],
    experimental: { projectStatus: true, insight: true },
  };
}
