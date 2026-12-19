import { useState } from 'react'
import { EyeIcon, EyeOffIcon } from '@/components/icons'
import { IconButton } from './button'
import { TextField, type TextFieldProps } from './input'

type PasswordFieldProps = Omit<TextFieldProps, 'type' | 'trailing'>

/**
 * A password input with a show/hide button, so people can check what they typed instead of
 * typing it twice.
 */
export function PasswordField(props: PasswordFieldProps) {
  const [visible, setVisible] = useState(false)

  return (
    <TextField
      {...props}
      type={visible ? 'text' : 'password'}
      spellCheck={false}
      autoCapitalize="off"
      trailing={
        <IconButton
          size="sm"
          label={visible ? 'Hide password' : 'Show password'}
          aria-pressed={visible}
          onClick={() => setVisible((value) => !value)}
          className="text-ink-muted"
        >
          {visible ? <EyeOffIcon className="size-4" /> : <EyeIcon className="size-4" />}
        </IconButton>
      }
    />
  )
}
