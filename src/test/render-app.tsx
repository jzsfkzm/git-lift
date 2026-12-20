import { App } from '../app.js';
import { openRepository, type Repository } from '../git/repository.js';
import type { ViewId } from '../ui/views.js';
import { renderUi, type RenderedUi } from './render-ui.js';
import type { TempRepo } from './temp-repo.js';

export type RenderedApp = RenderedUi & { repository: Repository };

/**
 * Renders the whole app on a real repository, opened on the given view.
 * `overrides` replaces single operations, e.g. to make one fail or hang.
 */
export async function renderApp(
  repo: TempRepo,
  view?: ViewId,
  options: {
    modelPreferences?: string;
    rows?: number;
    columns?: number;
    overrides?: Partial<Repository>;
  } = {},
): Promise<RenderedApp> {
  const repository = {
    ...(await openRepository(repo.dir)),
    ...options.overrides,
  };
  const ui = renderUi(
    <App
      repository={repository}
      initialView={view}
      modelPreferences={options.modelPreferences}
    />,
    {
      rows: options.rows,
      columns: options.columns,
    },
  );

  return { ...ui, repository };
}
