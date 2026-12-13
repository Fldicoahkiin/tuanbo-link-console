import { windowsSystemExecutable } from './windows-system-executable';

/** Windows PowerShell can still return an exited PID from both CIM and Get-Process.
 * A missing HasExited value (limited access) is not proof of exit. */
export const runningProcessScript = [
  'function Get-TbRunningProcess([int]$processId) {',
  '  try { $p=Get-Process -Id $processId -ErrorAction Stop }',
  "  catch { if($_.FullyQualifiedErrorId -like 'NoProcessFoundForGivenId,*'){ return }; throw }",
  '  if ($p.HasExited -ne $true) { $p }',
  '}'
].join('\n');

/** Windows 自带组件必须通过系统目录定位，不能依赖用户 PATH 或当前目录。 */
export async function windowsPowerShellExecutable(environment: NodeJS.ProcessEnv = process.env): Promise<string> {
  return windowsSystemExecutable('powershell', environment);
}
