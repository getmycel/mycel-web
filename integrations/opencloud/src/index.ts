import {
  type ActionExtension,
  type AppMenuItemExtension,
  type ApplicationInformation,
  AppWrapperRoute,
  defineWebApplication,
  useUserStore,
} from '@opencloud-eu/web-pkg'
import { computed } from 'vue'
import { useGettext } from 'vue3-gettext'
import translations from '../l10n/translations.json'
import App from './App.vue'
import { useNewDocumentAction } from './newDocument'
import { applicationId, bundleRoute, startRoute } from './routes'
import Start from './Start.vue'

export default defineWebApplication({
  setup() {
    const { $gettext } = useGettext()
    const userStore = useUserStore()

    // The editors: the wrapper loads the file, tracks unsaved changes and saves (with ETag checks).
    const routes = [
      {
        // `/mycel`: the app drawer's page. Static, so it wins over the editor's optional path.
        name: startRoute,
        path: '/',
        component: Start,
        meta: { authContext: 'user' },
      },
      {
        name: bundleRoute,
        path: '/bundle/:driveAliasAndItem(.*)?',
        component: AppWrapperRoute(App, {
          applicationId,
          fileContentOptions: { responseType: 'arraybuffer' },
        }),
        meta: { authContext: 'hybrid', patchCleanPath: true },
      },
      {
        name: applicationId,
        path: '/:driveAliasAndItem(.*)?',
        component: AppWrapperRoute(App, { applicationId }),
        meta: { authContext: 'hybrid', patchCleanPath: true },
      },
    ]

    const appInfo: ApplicationInformation = {
      name: 'Mycel',
      id: applicationId,
      icon: 'file-text',
      color: '#2f7d5b',
      defaultExtension: 'typ',
      extensions: [
        {
          extension: 'typ',
          routeName: applicationId,
          newFileMenu: {
            menuTitle() {
              return $gettext('Typst document')
            },
          },
        },
        {
          // A page with its files and packages in one file (a zip).
          extension: 'mycel',
          routeName: bundleRoute,
          newFileMenu: {
            menuTitle() {
              return $gettext('Mycel document')
            },
          },
        },
      ],
    }

    // "New Mycel document" in the editor's ⋮ menu (it shows only in the editor, for signed-in users).
    const newDocument = useNewDocumentAction()

    // The app drawer entry, for signed-in users (not on public links).
    const extensions = computed<(AppMenuItemExtension | ActionExtension)[]>(() =>
      userStore.user
        ? [
            newDocument,
            {
              id: `app.${applicationId}.menuItem`,
              type: 'appMenuItem',
              label: () => 'Mycel',
              color: appInfo.color,
              icon: appInfo.icon,
              priority: 30,
              path: `/${applicationId}`,
            },
          ]
        : [],
    )

    return { appInfo, routes, translations, extensions }
  },
})
