import { configLocalPath, configPath } from '../../core/paths';
import { configRow, projectRelative } from '../../core/projectPresentation';
import type { ProjectContext, ProjectRegistry } from '../projects';
import { type MetaNode, MetaTreeProvider } from './projectNodes';

/**
 * Project view: `.migent/config.yaml` and `.migent/config.local.yaml` as two rows. A missing project file is
 * unavailable and a missing local file is merely "not created"; neither is created by the view.
 */
export class ProjectTreeProvider extends MetaTreeProvider {
  constructor(registry: ProjectRegistry) {
    super(registry, 'config');
  }

  protected rows(context: ProjectContext, parent: MetaNode | undefined): MetaNode[] {
    const file = configPath(context.root);
    const localFile = configLocalPath(context.root);
    return [
      {
        kind: 'config',
        id: `config:${context.key}`,
        project: context.key,
        parent,
        file,
        scope: 'project',
        view: configRow(context.catalog.config(), projectRelative(context.root, file)),
      },
      {
        kind: 'config',
        id: `config-local:${context.key}`,
        project: context.key,
        parent,
        file: localFile,
        scope: 'local',
        view: configRow(context.catalog.localConfig(), projectRelative(context.root, localFile), 'local'),
      },
    ];
  }
}
