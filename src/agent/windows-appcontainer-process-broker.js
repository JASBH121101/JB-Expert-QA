import { spawn } from "node:child_process";
import path from "node:path";

const MAX_LINE_BYTES = 1024 * 1024;
const POWERSHELL_LAUNCHER = "\n$ErrorActionPreference = 'Stop'\n$ProgressPreference = 'SilentlyContinue'\n$cfg = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($env:JBQA_APPCONTAINER_CONFIG_B64)) | ConvertFrom-Json\n$source = @'\nusing System;\nusing System.ComponentModel;\nusing System.Runtime.InteropServices;\nusing System.Text;\nnamespace JBQAAppContainer {\n  [StructLayout(LayoutKind.Sequential)] public struct SecurityCapabilities {\n    public IntPtr AppContainerSid; public IntPtr Capabilities; public uint CapabilityCount; public uint Reserved;\n  }\n  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] public struct StartupInfo {\n    public uint cb; public string lpReserved; public string lpDesktop; public string lpTitle;\n    public uint dwX; public uint dwY; public uint dwXSize; public uint dwYSize;\n    public uint dwXCountChars; public uint dwYCountChars; public uint dwFillAttribute; public uint dwFlags;\n    public ushort wShowWindow; public ushort cbReserved2; public IntPtr lpReserved2;\n    public IntPtr hStdInput; public IntPtr hStdOutput; public IntPtr hStdError;\n  }\n  [StructLayout(LayoutKind.Sequential)] public struct StartupInfoEx { public StartupInfo StartupInfo; public IntPtr lpAttributeList; }\n  [StructLayout(LayoutKind.Sequential)] public struct ProcessInformation {\n    public IntPtr hProcess; public IntPtr hThread; public uint dwProcessId; public uint dwThreadId;\n  }\n  public static class Native {\n    const int HANDLE_LIST = 0x00020002, SECURITY_CAPABILITIES = 0x00020009;\n    const uint EXTENDED_STARTUPINFO_PRESENT = 0x00080000, CREATE_SUSPENDED = 4,\n      CREATE_UNICODE_ENVIRONMENT = 0x400, CREATE_NO_WINDOW = 0x08000000,\n      STARTF_USESTDHANDLES = 0x100, TOKEN_QUERY = 8;\n    const int TokenIsAppContainer = 29, TokenCapabilities = 30, TokenAppContainerSid = 31;\n    [DllImport(\"userenv.dll\", CharSet=CharSet.Unicode)] static extern int CreateAppContainerProfile(string n,string d,string desc,IntPtr c,uint count,out IntPtr sid);\n    [DllImport(\"userenv.dll\", CharSet=CharSet.Unicode)] static extern int DeriveAppContainerSidFromAppContainerName(string n,out IntPtr sid);\n    [DllImport(\"userenv.dll\", CharSet=CharSet.Unicode)] static extern int DeleteAppContainerProfile(string n);\n    [DllImport(\"kernel32.dll\", SetLastError=true)] static extern IntPtr GetStdHandle(int n);\n    [DllImport(\"kernel32.dll\", SetLastError=true)] static extern bool InitializeProcThreadAttributeList(IntPtr p,int c,int f,ref IntPtr s);\n    [DllImport(\"kernel32.dll\", SetLastError=true)] static extern bool UpdateProcThreadAttribute(IntPtr p,uint f,IntPtr a,IntPtr v,UIntPtr s,IntPtr old,IntPtr ret);\n    [DllImport(\"kernel32.dll\")] static extern void DeleteProcThreadAttributeList(IntPtr p);\n    [DllImport(\"advapi32.dll\", CharSet=CharSet.Unicode, SetLastError=true)] static extern bool CreateProcessAsUser(IntPtr token,string app,StringBuilder cmd,IntPtr pa,IntPtr ta,bool inherit,uint flags,IntPtr env,string cwd,ref StartupInfoEx si,out ProcessInformation pi);\n    [DllImport(\"advapi32.dll\", SetLastError=true)] static extern bool OpenProcessToken(IntPtr p,uint access,out IntPtr token);\n    [DllImport(\"advapi32.dll\", SetLastError=true)] static extern bool GetTokenInformation(IntPtr t,int cls,IntPtr b,int len,out int returned);\n    [DllImport(\"advapi32.dll\", CharSet=CharSet.Unicode, SetLastError=true)] static extern bool ConvertSidToStringSid(IntPtr sid,out IntPtr text);\n    [DllImport(\"kernel32.dll\", SetLastError=true)] static extern IntPtr LocalFree(IntPtr p);\n    [DllImport(\"kernel32.dll\", SetLastError=true)] static extern IntPtr FreeSid(IntPtr p);\n    [DllImport(\"kernel32.dll\", SetLastError=true)] static extern bool IsProcessInJob(IntPtr p,IntPtr j,out bool result);\n    [DllImport(\"kernel32.dll\", SetLastError=true)] static extern uint ResumeThread(IntPtr t);\n    [DllImport(\"kernel32.dll\", SetLastError=true)] static extern uint WaitForSingleObject(IntPtr h,uint ms);\n    [DllImport(\"kernel32.dll\", SetLastError=true)] static extern bool GetExitCodeProcess(IntPtr p,out uint code);\n    [DllImport(\"kernel32.dll\", SetLastError=true)] static extern bool CloseHandle(IntPtr h);\n    [DllImport(\"kernel32.dll\", SetLastError=true)] static extern bool TerminateProcess(IntPtr p,uint code);\n    static Exception Fail(string op) { return new Win32Exception(Marshal.GetLastWin32Error(),op); }\n    static string SidText(IntPtr sid) {\n      IntPtr p; if(!ConvertSidToStringSid(sid,out p)) throw Fail(\"ConvertSidToStringSid\");\n      try { return Marshal.PtrToStringUni(p); } finally { LocalFree(p); }\n    }\n    static int TokenInt(IntPtr token,int cls) {\n      IntPtr b=Marshal.AllocHGlobal(4096);\n      try { int n; if(!GetTokenInformation(token,cls,b,4096,out n)) throw Fail(\"GetTokenInformation\"); return Marshal.ReadInt32(b); }\n      finally { Marshal.FreeHGlobal(b); }\n    }\n    static string TokenSid(IntPtr token) {\n      IntPtr b=Marshal.AllocHGlobal(4096);\n      try { int n; if(!GetTokenInformation(token,TokenAppContainerSid,b,4096,out n)) throw Fail(\"GetTokenInformation(AppContainerSid)\");\n        IntPtr sid=Marshal.ReadIntPtr(b); if(sid==IntPtr.Zero) throw new InvalidOperationException(\"APPCONTAINER_SID_MISSING\"); return SidText(sid); }\n      finally { Marshal.FreeHGlobal(b); }\n    }\n    static string Quote(string v) {\n      StringBuilder b=new StringBuilder(); b.Append('\"'); int slashes=0;\n      foreach(char c in v) { if(c=='\\\\'){slashes++;continue;} if(c=='\"'){b.Append('\\\\',slashes*2+1);b.Append('\"');slashes=0;continue;} b.Append('\\\\',slashes);slashes=0;b.Append(c); }\n      b.Append('\\\\',slashes*2); b.Append('\"'); return b.ToString();\n    }\n    public static string CreateProfile(string name) {\n      IntPtr sid=IntPtr.Zero; int hr=CreateAppContainerProfile(name,name,name,IntPtr.Zero,0,out sid);\n      if(hr==unchecked((int)0x800700B7)) hr=DeriveAppContainerSidFromAppContainerName(name,out sid);\n      if(hr<0 || sid==IntPtr.Zero) throw new InvalidOperationException(\"CREATE_APPCONTAINER_PROFILE_FAILED\");\n      try { return SidText(sid); } finally { FreeSid(sid); }\n    }\n    public static string Launch(string name,string node,string worker,string cwd,string envBlock,out IntPtr processHandle,out IntPtr threadHandle,out uint processId) {\n      processHandle=IntPtr.Zero; threadHandle=IntPtr.Zero; processId=0;\n      IntPtr sid=IntPtr.Zero, attrs=IntPtr.Zero, cap=IntPtr.Zero, handlesPtr=IntPtr.Zero, env=IntPtr.Zero;\n      ProcessInformation pi=new ProcessInformation();\n      try {\n        int hr=DeriveAppContainerSidFromAppContainerName(name,out sid);\n        if(hr<0 || sid==IntPtr.Zero) throw new InvalidOperationException(\"APPCONTAINER_PROFILE_SID_UNAVAILABLE\");\n        string sidText=SidText(sid);\n        IntPtr stdin=GetStdHandle(-10), stdout=GetStdHandle(-11), stderr=GetStdHandle(-12);\n        if(stdin==IntPtr.Zero || stdout==IntPtr.Zero || stderr==IntPtr.Zero ||\n           stdin==new IntPtr(-1) || stdout==new IntPtr(-1) || stderr==new IntPtr(-1))\n          throw new InvalidOperationException(\"APPCONTAINER_CONTROL_HANDLES_UNAVAILABLE\");\n        IntPtr size=IntPtr.Zero; InitializeProcThreadAttributeList(IntPtr.Zero,2,0,ref size);\n        if(size==IntPtr.Zero) throw Fail(\"InitializeProcThreadAttributeList(size)\");\n        attrs=Marshal.AllocHGlobal(size);\n        if(!InitializeProcThreadAttributeList(attrs,2,0,ref size)) throw Fail(\"InitializeProcThreadAttributeList\");\n        SecurityCapabilities sc=new SecurityCapabilities(); sc.AppContainerSid=sid; sc.Capabilities=IntPtr.Zero; sc.CapabilityCount=0; sc.Reserved=0;\n        cap=Marshal.AllocHGlobal(Marshal.SizeOf(typeof(SecurityCapabilities))); Marshal.StructureToPtr(sc,cap,false);\n        if(!UpdateProcThreadAttribute(attrs,0,new IntPtr(SECURITY_CAPABILITIES),cap,(UIntPtr)Marshal.SizeOf(typeof(SecurityCapabilities)),IntPtr.Zero,IntPtr.Zero))\n          throw Fail(\"UpdateProcThreadAttribute(SecurityCapabilities)\");\n        IntPtr[] list=new IntPtr[]{stdin,stdout,stderr}; handlesPtr=Marshal.AllocHGlobal(IntPtr.Size*3);\n        for(int i=0;i<3;i++) Marshal.WriteIntPtr(handlesPtr,i*IntPtr.Size,list[i]);\n        if(!UpdateProcThreadAttribute(attrs,0,new IntPtr(HANDLE_LIST),handlesPtr,(UIntPtr)(IntPtr.Size*3),IntPtr.Zero,IntPtr.Zero))\n          throw Fail(\"UpdateProcThreadAttribute(HandleList)\");\n        StartupInfoEx si=new StartupInfoEx(); si.StartupInfo.cb=(uint)Marshal.SizeOf(typeof(StartupInfoEx));\n        si.StartupInfo.dwFlags=STARTF_USESTDHANDLES; si.StartupInfo.hStdInput=stdin; si.StartupInfo.hStdOutput=stdout; si.StartupInfo.hStdError=stderr; si.lpAttributeList=attrs;\n        env=Marshal.StringToHGlobalUni(envBlock);\n        StringBuilder cmd=new StringBuilder(Quote(node)+\" \"+Quote(worker));\n        if(!CreateProcessAsUser(IntPtr.Zero,node,cmd,IntPtr.Zero,IntPtr.Zero,true,\n          EXTENDED_STARTUPINFO_PRESENT|CREATE_SUSPENDED|CREATE_UNICODE_ENVIRONMENT|CREATE_NO_WINDOW,\n          env,cwd,ref si,out pi)) throw Fail(\"CreateProcessAsUser(AppContainer)\");\n        IntPtr token; if(!OpenProcessToken(pi.hProcess,TOKEN_QUERY,out token)) throw Fail(\"OpenProcessToken(AppContainer)\");\n        try {\n          int isApp=TokenInt(token,TokenIsAppContainer), capCount=TokenInt(token,TokenCapabilities);\n          string actualSid=TokenSid(token); bool inJob;\n          if(!IsProcessInJob(pi.hProcess,IntPtr.Zero,out inJob)) throw Fail(\"IsProcessInJob(AppContainer)\");\n          if(isApp!=1 || actualSid!=sidText || capCount!=0 || !inJob)\n            throw new InvalidOperationException(\"APPCONTAINER_TOKEN_OR_JOB_VERIFICATION_FAILED\");\n        } finally { CloseHandle(token); }\n        if(ResumeThread(pi.hThread)==0xFFFFFFFF) throw Fail(\"ResumeThread(AppContainer)\");\n        processHandle=pi.hProcess; threadHandle=pi.hThread; processId=pi.dwProcessId;\n        pi.hProcess=IntPtr.Zero; pi.hThread=IntPtr.Zero;\n        return sidText;\n      } catch {\n        if(pi.hProcess!=IntPtr.Zero){try{TerminateProcess(pi.hProcess,0xE0000001);}catch{} CloseHandle(pi.hProcess);}\n        if(pi.hThread!=IntPtr.Zero) CloseHandle(pi.hThread);\n        throw;\n      } finally {\n        if(attrs!=IntPtr.Zero){try{DeleteProcThreadAttributeList(attrs);}catch{} Marshal.FreeHGlobal(attrs);}\n        if(cap!=IntPtr.Zero) Marshal.FreeHGlobal(cap);\n        if(handlesPtr!=IntPtr.Zero) Marshal.FreeHGlobal(handlesPtr);\n        if(env!=IntPtr.Zero) Marshal.FreeHGlobal(env);\n        if(sid!=IntPtr.Zero) FreeSid(sid);\n      }\n    }\n    public static uint WaitAndClose(IntPtr p,IntPtr t) {\n      if(WaitForSingleObject(p,0xFFFFFFFF)!=0) throw Fail(\"WaitForSingleObject(AppContainer)\");\n      uint exit; if(!GetExitCodeProcess(p,out exit)) throw Fail(\"GetExitCodeProcess(AppContainer)\");\n      CloseHandle(p); CloseHandle(t); return exit;\n    }\n    public static void DeleteProfile(string name) {\n      int hr=DeleteAppContainerProfile(name);\n      if(hr<0 && hr!=unchecked((int)0x80070002) && hr!=unchecked((int)0x80070490)) throw new InvalidOperationException(\"DELETE_APPCONTAINER_PROFILE_FAILED\");\n    }\n  }\n}\n'@\ntry {\n  Add-Type -TypeDefinition $source -Language CSharp -ErrorAction Stop\n} catch {\n  $typeName = $_.Exception.GetType().Name\n  $hrText = '0x{0:X8}' -f ([uint32]$_.Exception.HResult)\n  [Console]::Error.WriteLine(\"[JBQA_APPCONTAINER_COMPILE_FAILED] \" + $typeName + \" \" + $hrText)\n  exit 1\n}\n$profileName = [string]$cfg.profileName\n$profileCreated = $false\n$processHandle = [IntPtr]::Zero\n$threadHandle = [IntPtr]::Zero\n$processId = [uint32]0\n$finalExitCode = 1\ntry {\n  $sidText = [JBQAAppContainer.Native]::CreateProfile($profileName)\n  $profileCreated = $true\n  $sid = [System.Security.Principal.SecurityIdentifier]::new($sidText)\n  $inherit = [System.Security.AccessControl.InheritanceFlags]::ContainerInherit -bor [System.Security.AccessControl.InheritanceFlags]::ObjectInherit\n  $propagation = [System.Security.AccessControl.PropagationFlags]::None\n  $allowRead = [System.Security.AccessControl.FileSystemAccessRule]::new($sid,[System.Security.AccessControl.FileSystemRights]::ReadAndExecute,$inherit,$propagation,[System.Security.AccessControl.AccessControlType]::Allow)\n  $denyWrite = [System.Security.AccessControl.FileSystemRights]::Write -bor [System.Security.AccessControl.FileSystemRights]::Delete -bor [System.Security.AccessControl.FileSystemRights]::DeleteSubdirectoriesAndFiles -bor [System.Security.AccessControl.FileSystemRights]::ChangePermissions -bor [System.Security.AccessControl.FileSystemRights]::TakeOwnership\n  $denyModule = [System.Security.AccessControl.FileSystemAccessRule]::new($sid,$denyWrite,$inherit,$propagation,[System.Security.AccessControl.AccessControlType]::Deny)\n  $rootAcl = Get-Acl -LiteralPath ([string]$cfg.executionRoot)\n  $allowRootTraverse = [System.Security.AccessControl.FileSystemAccessRule]::new(\n    $sid,[System.Security.AccessControl.FileSystemRights]::ReadAndExecute,\n    [System.Security.AccessControl.InheritanceFlags]::None,\n    [System.Security.AccessControl.PropagationFlags]::None,\n    [System.Security.AccessControl.AccessControlType]::Allow\n  )\n  $denyRootWrite = [System.Security.AccessControl.FileSystemAccessRule]::new(\n    $sid,\n    [System.Security.AccessControl.FileSystemRights]::Write -bor\n      [System.Security.AccessControl.FileSystemRights]::Delete -bor\n      [System.Security.AccessControl.FileSystemRights]::DeleteSubdirectoriesAndFiles -bor\n      [System.Security.AccessControl.FileSystemRights]::ChangePermissions -bor\n      [System.Security.AccessControl.FileSystemRights]::TakeOwnership,\n    [System.Security.AccessControl.InheritanceFlags]::None,\n    [System.Security.AccessControl.PropagationFlags]::None,\n    [System.Security.AccessControl.AccessControlType]::Deny\n  )\n  $rootAcl.AddAccessRule($allowRootTraverse)\n  $rootAcl.AddAccessRule($denyRootWrite)\n  Set-Acl -LiteralPath ([string]$cfg.executionRoot) -AclObject $rootAcl\n  foreach($readOnlyPath in @([string]$cfg.workspaceRoot,[string]$cfg.nodeRoot,[string]$cfg.bootstrapRoot)) {\n    $acl = Get-Acl -LiteralPath $readOnlyPath\n    $acl.AddAccessRule($allowRead)\n    $acl.AddAccessRule($denyModule)\n    Set-Acl -LiteralPath $readOnlyPath -AclObject $acl\n  }\n  $scratchAcl = Get-Acl -LiteralPath ([string]$cfg.scratchRoot)\n  $allowScratch = [System.Security.AccessControl.FileSystemAccessRule]::new($sid,[System.Security.AccessControl.FileSystemRights]::Modify,$inherit,$propagation,[System.Security.AccessControl.AccessControlType]::Allow)\n  $scratchAcl.AddAccessRule($allowScratch)\n  Set-Acl -LiteralPath ([string]$cfg.scratchRoot) -AclObject $scratchAcl\n\n  $pairs = @(\n    \"APPDATA=$($cfg.scratchRoot)\",\"HOME=$($cfg.scratchRoot)\",\"LOCALAPPDATA=$($cfg.scratchRoot)\",\n    \"PATH=$($cfg.nodeRoot)\",\"SystemDrive=$([System.IO.Path]::GetPathRoot($env:SystemRoot).TrimEnd('\\'))\",\n    \"SystemRoot=$env:SystemRoot\",\"TEMP=$($cfg.scratchRoot)\",\"TMP=$($cfg.scratchRoot)\",\n    \"TMPDIR=$($cfg.scratchRoot)\",\"USERPROFILE=$($cfg.scratchRoot)\",\"WINDIR=$env:SystemRoot\",\n    \"JBQA_APP_CONTAINER_STDIO=1\",\"JBQA_APP_CONTAINER_TOKEN_VERIFIED=1\",\n    \"JBQA_APP_CONTAINER_SID=$sidText\",\"JBQA_APP_CONTAINER_CAPABILITY_COUNT=0\",\n    \"JBQA_APP_CONTAINER_WORKSPACE_ROOT=$($cfg.workspaceRoot)\",\n    \"JBQA_APP_CONTAINER_SCRATCH_ROOT=$($cfg.scratchRoot)\",\n    \"JBQA_APP_CONTAINER_ORIGINAL_ROOT=$($cfg.originalModuleRoot)\",\n    \"JBQA_APP_CONTAINER_ORIGINAL_MODULE=$($cfg.originalModulePath)\",\n    \"JBQA_APP_CONTAINER_HOST_PID=$($cfg.hostPid)\",\n    \"JBQA_APP_CONTAINER_NETWORK_PROBE_PORT=$($cfg.networkProbePort)\"\n  ) | Sort-Object\n  $environmentBlock = [string]::Join([char]0,$pairs) + [char]0 + [char]0\n  $sidText = [JBQAAppContainer.Native]::Launch(\n    $profileName,[string]$cfg.nodeExecutable,[string]$cfg.workerScript,\n    [string]$cfg.workspaceCwd,$environmentBlock,\n    [ref]$processHandle,[ref]$threadHandle,[ref]$processId\n  )\n  [Console]::Error.WriteLine(\"[JBQA_APPCONTAINER_READY] \" + $sidText + \" \" + $processId.ToString())\n  $exitCode = [JBQAAppContainer.Native]::WaitAndClose($processHandle,$threadHandle)\n  $processHandle = [IntPtr]::Zero\n  $threadHandle = [IntPtr]::Zero\n  $finalExitCode = [int]$exitCode\n} catch {\n  $typeName = $_.Exception.GetType().Name\n  $hrText = '0x{0:X8}' -f ([uint32]$_.Exception.HResult)\n  [Console]::Error.WriteLine(\"[JBQA_APPCONTAINER_FAILURE] \" + $typeName + \" \" + $hrText)\n  $finalExitCode = 1\n} finally {\n  if($processHandle -ne [IntPtr]::Zero) { try { [JBQAAppContainer.Native]::WaitAndClose($processHandle,$threadHandle) | Out-Null } catch {} }\n  if($profileCreated) { try { [JBQAAppContainer.Native]::DeleteProfile($profileName) } catch {} }\n}\nexit $finalExitCode\n";

function encodePowerShell(value) { return Buffer.from(value, "utf16le").toString("base64"); }
function send(message) {
  if (!process.connected) return;
  try { process.send(message, (error) => { if (error) process.exit(1); }); }
  catch { process.exit(1); }
}
function validMessage(value) {
  return value && typeof value === "object" && !Array.isArray(value) &&
    value.protocol === "jb-expert-qa.local-process/v1" &&
    ["initialize", "execute", "cancel"].includes(value.type);
}
export function startWindowsAppContainerProcessBroker() {
  let launcher = null;
  let initialized = false;
  let closed = false;
  let output = "";
  const systemRoot = process.env.SystemRoot ?? process.env.WINDIR;
  if (!systemRoot) { fail("SYSTEM_ROOT_MISSING"); return; }
  const powershell = path.join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  function fail(code = "BROKER_FAILED") {
    if (closed) return;
    closed = true;
    const safeCode = typeof code === "string" && /^[A-Z0-9_]{1,64}$/u.test(code)
      ? code
      : "BROKER_FAILED";
    try { launcher?.kill(); } catch {}
    process.stderr.write("[jbqa-appcontainer-broker] " + safeCode + "\n", () => process.exit(1));
  }
  function consume(chunk) {
    output += chunk.toString("utf8");
    if (Buffer.byteLength(output, "utf8") > MAX_LINE_BYTES) { fail("PROTOCOL_LIMIT"); return; }
    while (true) {
      const at = output.indexOf("\n");
      if (at < 0) break;
      const line = output.slice(0, at).trim();
      output = output.slice(at + 1);
      if (!line) continue;
      let message;
      try { message = JSON.parse(line); } catch { fail("PROTOCOL_INVALID_JSON"); return; }
      if (!validMessage(message) || !["ready", "result", "failure"].includes(message.type)) { fail("PROTOCOL_INVALID_MESSAGE"); return; }
      send(message);
    }
  }
  function start() {
    const encoded = encodePowerShell(POWERSHELL_LAUNCHER);
    const env = Object.create(null);
    for (const key of ["SystemRoot", "WINDIR", "TEMP", "TMP", "PATH", "JBQA_APPCONTAINER_CONFIG_B64"]) {
      const value = process.env[key];
      if (typeof value === "string" && !/[\0\r\n]/u.test(value)) env[key] = value;
    }
    if (!env.JBQA_APPCONTAINER_CONFIG_B64) { fail("CONFIG_MISSING"); return; }
    try {
      launcher = spawn(powershell, ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", encoded], {
        windowsHide: true, stdio: ["pipe", "pipe", "pipe"], env
      });
    } catch (error) {
      const code = typeof error?.code === "string" && /^[A-Z0-9_]{1,64}$/u.test(error.code)
        ? error.code : "POWERSHELL_SPAWN_FAILED";
      fail(code);
      return;
    }
    launcher.stdout.on("data", consume);
    launcher.stderr.on("data", (chunk) => {
      const text = chunk.toString("utf8");
      if (!text.includes("[JBQA_APPCONTAINER_READY]")) process.stderr.write(text);
    });
    launcher.on("error", (error) => {
      const code = typeof error?.code === "string" && /^[A-Z0-9_]{1,64}$/u.test(error.code)
        ? error.code : "POWERSHELL_PROCESS_ERROR";
      fail(code);
    });
    launcher.on("close", (code) => {
      if (closed) return;
      closed = true;
      if (output.trim()) {
        try { send(JSON.parse(output.trim())); } catch {
          process.stderr.write("[jbqa-appcontainer-broker] FINAL_PROTOCOL_INVALID\\n", () => process.exit(1));
          return;
        }
      }
      if (code !== 0) {
        process.stderr.write("[jbqa-appcontainer-broker] POWERSHELL_EXIT_" +
          String(Number.isInteger(code) ? code : "UNKNOWN") + "\\n", () => process.exit(1));
        return;
      }
      process.exit(0);
    });
  }
  process.on("message", (message) => {
    if (closed || !validMessage(message)) { fail("PARENT_PROTOCOL_INVALID"); return; }
    if (message.type === "initialize") {
      if (initialized) { fail("ALREADY_INITIALIZED"); return; }
      initialized = true;
      start();
    }
    if (launcher && !launcher.killed) {
      try { launcher.stdin.write(JSON.stringify(message) + "\n"); }
      catch { fail(); }
    } else if (message.type !== "initialize") fail("POWERSHELL_NOT_READY");
  });
  process.on("disconnect", () => {
    closed = true;
    try { launcher?.stdin.end(); } catch {}
    try { launcher?.kill(); } catch {}
  });
}
