import { aiServicePlugin } from './aiServicePlugin.ts';
import { exportProfilesPlugin } from './exportProfileStore.ts';
import { imageWorkspacePlugin } from './imageWorkspaceStore.ts';
import { integrationPlugin } from './integrationPlugin.ts';
import { pluginPackagesPlugin } from './pluginPackagePlugin.ts';
import { publicationPlugin } from './publicationPlugin.ts';
import { researchLibraryPlugin } from './researchLibraryPlugin.ts';

export function localServicePlugins() {
  return [researchLibraryPlugin(), integrationPlugin(), pluginPackagesPlugin(), publicationPlugin(), exportProfilesPlugin(), imageWorkspacePlugin(), aiServicePlugin()];
}
