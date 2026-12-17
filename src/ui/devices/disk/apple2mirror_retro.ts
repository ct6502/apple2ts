import { showGlobalProgressModal } from "../../ui_utilities"
import type { RetroControlMetadata, RetroMenuContext } from "../../retro/retromenucontext"
import { controlFromJson, choiceBinding, type RetroControlBindings } from "../../retro/retrocontrolmetadata"
import { handleSetDiskFromURL } from "./driveprops"
import {
  filterApple2MirrorTitles,
  getApple2MirrorCategories,
  loadApple2MirrorCatalogOnce,
  type Apple2MirrorCatalog,
  type Apple2MirrorTitle,
} from "./apple2mirror"

const PAGE_SIZE = 50

const apple2MirrorTemplateBindings: RetroControlBindings = {
  "diskDrives.apple2Mirror.category": { label: (): string => "Category" },
  "diskDrives.apple2Mirror.title": { label: (): string => "Title" },
  "diskDrives.apple2Mirror.resultsSeparator": { label: (): string => "Results" },
  "diskDrives.apple2Mirror.result": { label: (): string => "" },
}

type Apple2MirrorRetroState = {
  category: Apple2MirrorCatalog | null
  loading: boolean
  categoryIndex: number
  query: string
  page: number
}

const initialState = (): Apple2MirrorRetroState => ({
  category: null,
  loading: false,
  categoryIndex: 0,
  query: "",
  page: 1,
})

const ensureCatalog = async (state: Apple2MirrorRetroState) => {
  if (state.loading || state.category) return
  state.loading = true
  showGlobalProgressModal(true, "Loading Apple II Mirror")
  try {
    state.category = await loadApple2MirrorCatalogOnce()
  } finally {
    state.loading = false
    showGlobalProgressModal(false)
  }
}

const categoryIds = (catalog: Apple2MirrorCatalog | null): string[] => {
  if (!catalog) return ["all"]
  return ["all", ...getApple2MirrorCategories(catalog.titles).map(category => category.id)]
}

const categoryLabel = (context: RetroMenuContext, id: string): string => {
  switch (id) {
    case "all": return context.t("apple2Mirror.all")
    case "collections": return context.t("apple2Mirror.categories.collections")
    case "library": return context.t("apple2Mirror.categories.library")
    case "iigs": return context.t("apple2Mirror.categories.iigs")
    case "demoscene": return context.t("apple2Mirror.categories.demoscene")
    case "modern": return context.t("apple2Mirror.categories.modern")
    case "historic": return context.t("apple2Mirror.categories.historic")
    case "asimov": return context.t("apple2Mirror.categories.asimov")
    case "sites": return context.t("apple2Mirror.categories.sites")
    case "tools": return context.t("apple2Mirror.categories.tools")
    case "docs": return context.t("apple2Mirror.categories.docs")
    case "releases": return context.t("apple2Mirror.categories.releases")
    default: return id
  }
}

const primaryDisk = (title: Apple2MirrorTitle) => title.disks[0]

const buildItems = (
  context: RetroMenuContext,
  driveIndex: number,
  state: Apple2MirrorRetroState,
): RetroControlMetadata[] => {
  const catalog = state.category
  const categories = categoryIds(catalog)
  const selectedCategory = categories[state.categoryIndex] || "all"
  const titles = catalog ? filterApple2MirrorTitles(catalog.titles, { category: selectedCategory, query: state.query }) : []
  const visible = titles.slice(0, state.page * PAGE_SIZE)

  const categoryBase = controlFromJson(
    "diskTemplates",
    "diskDrives.{{driveIndex}}.apple2Mirror.category",
    apple2MirrorTemplateBindings,
    { driveIndex },
  )
  const categoryControl: RetroControlMetadata = {
    ...categoryBase,
    ...choiceBinding({
      options: () => categories.map(id => ({ label: categoryLabel(context, id) })),
      currentIndex: () => state.categoryIndex,
      select: (_runtime, index) => {
        state.categoryIndex = index
        state.page = 1
      },
    }),
    action: async () => { await ensureCatalog(state) },
    refreshOptions: (runtime, index) => {
      state.categoryIndex = index
      state.page = 1
      return buildItems(runtime, driveIndex, state)
    },
  }

  const titleBase = controlFromJson(
    "diskTemplates",
    "diskDrives.{{driveIndex}}.apple2Mirror.title",
    apple2MirrorTemplateBindings,
    { driveIndex },
  )
  const titleControl: RetroControlMetadata = {
    ...titleBase,
    textValue: state.query,
    onTextInput: (runtime, value) => {
      state.query = value
      state.page = 1
      return buildItems(runtime, driveIndex, state)
    },
    action: async () => { await ensureCatalog(state) },
  }

  const controls: RetroControlMetadata[] = [categoryControl, titleControl]
  if (visible.length === 0) return controls

  controls.push(controlFromJson(
    "diskTemplates",
    "diskDrives.{{driveIndex}}.apple2Mirror.resultsSeparator",
    apple2MirrorTemplateBindings,
    { driveIndex },
  ))
  const resultBase = controlFromJson("diskTemplates", "diskDrives.apple2Mirror.result", apple2MirrorTemplateBindings)
  visible.forEach((title, index) => {
    const isLast = index === visible.length - 1
    const disk = primaryDisk(title)
    if (!disk) return
    controls.push({
      ...resultBase,
      id: `diskDrives.${driveIndex}.apple2Mirror.result.${encodeURIComponent(title.id)}`,
      label: title.title,
      action: async runtime => {
        showGlobalProgressModal(true, runtime.t("disk.downloadingDisk"))
        try {
          if (await handleSetDiskFromURL(disk.url, undefined, driveIndex)) runtime.close()
        } finally {
          showGlobalProgressModal(false)
        }
      },
      loadMoreOnNavigatePastEnd: isLast && visible.length < titles.length
        ? async runtime => {
          state.page += 1
          return buildItems(runtime, driveIndex, state)
        }
        : undefined,
    })
  })
  return controls
}

export const createRetroApple2MirrorControl = (driveIndex: number): RetroControlMetadata => {
  let state = initialState()
  const template = controlFromJson(
    "diskTemplates",
    "diskDrives.{{driveIndex}}.load.apple2Mirror",
    {},
    { driveIndex },
  )
  return {
    ...template,
    dynamicChildren: (context, items) => {
      if (items === undefined) state = initialState()
      return buildItems(context, driveIndex, state)
    },
  }
}
