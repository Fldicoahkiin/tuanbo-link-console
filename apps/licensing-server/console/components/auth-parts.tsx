import { useState, type ComponentProps } from 'react';
import { Check, Eye, EyeOff } from 'lucide-react';
import { cn } from '../lib/utils';
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from './ui/input-group';

/** 密码框，右侧一个显示 / 隐藏的眼睛按钮。点眼睛不会把焦点从输入框里拿走。 */
export function PasswordInput({ className, ...props }: Omit<ComponentProps<'input'>, 'type'>) {
  const [shown, setShown] = useState(false);
  return <InputGroup className={cn('h-9', className)}>
    <InputGroupInput {...props} type={shown ? 'text' : 'password'} />
    <InputGroupAddon align="inline-end">
      <InputGroupButton size="icon-xs" aria-label={shown ? '隐藏密码' : '显示密码'} title={shown ? '隐藏密码' : '显示密码'}
        onMouseDown={event => event.preventDefault()} onClick={() => setShown(value => !value)}>
        {shown ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
      </InputGroupButton>
    </InputGroupAddon>
  </InputGroup>;
}

/** 设置密码时实时说还差几位。 */
export function PasswordLength({ id, length, minimum }: { id: string; length: number; minimum: number }) {
  const short = minimum - length;
  return <p id={id} className={cn('flex items-center gap-1 text-xs', short > 0 ? 'text-muted-foreground' : 'text-success')}>
    {short > 0 ? `还差 ${short} 位` : <><Check className="size-3.5" aria-hidden="true" />长度够了</>}
  </p>;
}
