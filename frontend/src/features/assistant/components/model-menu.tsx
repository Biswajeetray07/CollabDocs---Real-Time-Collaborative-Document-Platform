import { CheckIcon, ChevronDownIcon } from '@/components/icons'
import { Menu, MenuItem } from '@/components/ui/menu'
import { chooseModel, modelIds, models, useModelChoice } from '../model-choice'

/** Which model answers. One that reached its limit cannot be chosen until it is free again. */
export function ModelMenu() {
  const { chosen, locked } = useModelChoice()

  return (
    <Menu
      label={`Model: ${models[chosen].label}`}
      align="start"
      triggerClassName="inline-flex items-center gap-1 rounded-chip px-2 py-1 text-caption font-medium text-ink-muted hover:bg-surface-soft hover:text-ink-strong"
      trigger={
        <>
          {models[chosen].label}
          <ChevronDownIcon className="size-3.5" />
        </>
      }
      menuClassName="w-80"
      header={
        <p className="text-caption text-ink-muted">
          GPT-OSS and Qwen only chat about the open document. To change it or search the
          workspace, use Auto or NVIDIA.
        </p>
      }
    >
      {modelIds.map((id) => (
        <MenuItem
          key={id}
          disabled={locked[id] !== undefined}
          icon={id === chosen && <CheckIcon className="size-4" />}
          onSelect={() => chooseModel(id)}
        >
          {/* The empty place keeps the names in line. */}
          {id !== chosen && <span className="size-4 shrink-0" />}
          <span className="flex-1">{models[id].label}</span>
          <span className="truncate text-caption text-ink-faint">
            {locked[id] ? `Back ${locked[id]}` : models[id].hint}
          </span>
        </MenuItem>
      ))}
    </Menu>
  )
}
