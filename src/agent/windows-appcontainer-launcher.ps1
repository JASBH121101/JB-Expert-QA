
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
function Write-AppContainerPhase([string]$phase) {
  if ($phase -match '^[A-Z0-9_]{1,64}$') {
    [Console]::Out.WriteLine('__JBQA_PHASE__ ' + $phase)
    [Console]::Error.WriteLine('[JBQA_APPCONTAINER_PHASE] ' + $phase)
  }
}
Write-AppContainerPhase "SCRIPT_START"
try {
  $configBytes = [Convert]::FromBase64String($env:JBQA_APPCONTAINER_CONFIG_B64)
  Write-AppContainerPhase "CONFIG_DECODED"
  $configJson = [System.Text.Encoding]::UTF8.GetString($configBytes)
  Write-AppContainerPhase "CONFIG_UTF8_READY"
  $cfg = $configJson | ConvertFrom-Json
  Write-AppContainerPhase "CONFIG_PARSED"
} catch {
  $typeName = $_.Exception.GetType().Name
  [Console]::Out.WriteLine("__JBQA_FAILURE__ CONFIG_FAILED " + $typeName)
  [Console]::Error.WriteLine("[JBQA_APPCONTAINER_CONFIG_FAILED] " + $typeName)
  exit 1
}
function Write-AppContainerFailure([string]$label, $record) {
  $exception = $record.Exception
  $hrValue = ([int64]$exception.HResult) -band 4294967295L
  $hrText = '0x{0:X8}' -f $hrValue
  $lineNumber = if ($record.InvocationInfo) { [int]$record.InvocationInfo.ScriptLineNumber } else { 0 }
  $innerTypes = @()
  $nativeCode = "none"
  $cursor = $exception
  for ($depth = 0; $depth -lt 4 -and $null -ne $cursor.InnerException; $depth++) {
    $cursor = $cursor.InnerException
    $innerTypes += $cursor.GetType().Name
    if ($cursor -is [System.ComponentModel.Win32Exception]) {
      $nativeCode = [string]$cursor.NativeErrorCode
    }
  }
  $innerChain = if ($innerTypes.Count) { [string]::Join(">", $innerTypes) } else { "none" }
  [Console]::Out.WriteLine("__JBQA_FAILURE__ " + $label + " " + $exception.GetType().Name +
    " " + $hrText + " line=" + $lineNumber + " inner=" + $innerChain + " win32=" + $nativeCode)
  [Console]::Error.WriteLine("[" + $label + "] " + $exception.GetType().Name +
    " " + $hrText + " line=" + $lineNumber + " inner=" + $innerChain +
    " win32=" + $nativeCode)
}
$source = @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;
namespace JBQAAppContainer {
  [StructLayout(LayoutKind.Sequential)] public struct SecurityCapabilities {
    public IntPtr AppContainerSid; public IntPtr Capabilities; public uint CapabilityCount; public uint Reserved;
  }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] public struct StartupInfo {
    public uint cb; public string lpReserved; public string lpDesktop; public string lpTitle;
    public uint dwX; public uint dwY; public uint dwXSize; public uint dwYSize;
    public uint dwXCountChars; public uint dwYCountChars; public uint dwFillAttribute; public uint dwFlags;
    public ushort wShowWindow; public ushort cbReserved2; public IntPtr lpReserved2;
    public IntPtr hStdInput; public IntPtr hStdOutput; public IntPtr hStdError;
  }
  [StructLayout(LayoutKind.Sequential)] public struct StartupInfoEx { public StartupInfo StartupInfo; public IntPtr lpAttributeList; }
  [StructLayout(LayoutKind.Sequential)] public struct ProcessInformation {
    public IntPtr hProcess; public IntPtr hThread; public uint dwProcessId; public uint dwThreadId;
  }
  public static class Native {
    const int HANDLE_LIST = 0x00020002, SECURITY_CAPABILITIES = 0x00020009;
    const uint EXTENDED_STARTUPINFO_PRESENT = 0x00080000, CREATE_SUSPENDED = 4,
      CREATE_UNICODE_ENVIRONMENT = 0x400, CREATE_NO_WINDOW = 0x08000000,
      STARTF_USESTDHANDLES = 0x100, TOKEN_QUERY = 8;
    const int TokenIsAppContainer = 29, TokenCapabilities = 30, TokenAppContainerSid = 31;
    [DllImport("userenv.dll", CharSet=CharSet.Unicode, ExactSpelling=true)] static extern int DeriveAppContainerSidFromAppContainerName(string n,out IntPtr sid);
    [DllImport("userenv.dll", CharSet=CharSet.Unicode, ExactSpelling=true)] static extern int GetAppContainerFolderPath(string sid,out IntPtr folder);
    [DllImport("ole32.dll", ExactSpelling=true)] static extern void CoTaskMemFree(IntPtr value);
    [DllImport("kernel32.dll", SetLastError=true)] static extern IntPtr GetStdHandle(int n);
    [DllImport("kernel32.dll", SetLastError=true)] static extern uint GetFileType(IntPtr h);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool InitializeProcThreadAttributeList(IntPtr p,int c,int f,ref IntPtr s);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool UpdateProcThreadAttribute(IntPtr p,uint f,IntPtr a,IntPtr v,UIntPtr s,IntPtr old,IntPtr ret);
    [DllImport("kernel32.dll")] static extern void DeleteProcThreadAttributeList(IntPtr p);
    [DllImport("kernel32.dll", EntryPoint="CreateProcessW", CharSet=CharSet.Unicode, ExactSpelling=true, SetLastError=true)] static extern bool CreateProcess(string app,StringBuilder cmd,IntPtr pa,IntPtr ta,bool inherit,uint flags,IntPtr env,string cwd,ref StartupInfoEx si,out ProcessInformation pi);
    [DllImport("advapi32.dll", SetLastError=true)] static extern bool OpenProcessToken(IntPtr p,uint access,out IntPtr token);
    [DllImport("advapi32.dll", SetLastError=true)] static extern bool GetTokenInformation(IntPtr t,int cls,IntPtr b,int len,out int returned);
    [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern bool ConvertSidToStringSid(IntPtr sid,out IntPtr text);
    [DllImport("kernel32.dll", SetLastError=true)] static extern IntPtr LocalFree(IntPtr p);
    [DllImport("advapi32.dll", ExactSpelling=true, SetLastError=true)] static extern IntPtr FreeSid(IntPtr p);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool IsProcessInJob(IntPtr p,IntPtr j,out bool result);
    [DllImport("kernel32.dll", SetLastError=true)] static extern uint ResumeThread(IntPtr t);
    [DllImport("kernel32.dll", SetLastError=true)] static extern uint WaitForSingleObject(IntPtr h,uint ms);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool GetExitCodeProcess(IntPtr p,out uint code);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool CloseHandle(IntPtr h);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool TerminateProcess(IntPtr p,uint code);
    static Exception Fail(string op) { return new Win32Exception(Marshal.GetLastWin32Error(),op); }
    static string SidText(IntPtr sid) {
      IntPtr p; if(!ConvertSidToStringSid(sid,out p)) throw Fail("ConvertSidToStringSid");
      try { return Marshal.PtrToStringUni(p); } finally { LocalFree(p); }
    }
    static int TokenInt(IntPtr token,int cls) {
      IntPtr b=Marshal.AllocHGlobal(4096);
      try { int n; if(!GetTokenInformation(token,cls,b,4096,out n)) throw Fail("GetTokenInformation"); return Marshal.ReadInt32(b); }
      finally { Marshal.FreeHGlobal(b); }
    }
    static string TokenSid(IntPtr token) {
      IntPtr b=Marshal.AllocHGlobal(4096);
      try { int n; if(!GetTokenInformation(token,TokenAppContainerSid,b,4096,out n)) throw Fail("GetTokenInformation(AppContainerSid)");
        IntPtr sid=Marshal.ReadIntPtr(b); if(sid==IntPtr.Zero) throw new InvalidOperationException("APPCONTAINER_SID_MISSING"); return SidText(sid); }
      finally { Marshal.FreeHGlobal(b); }
    }
    static string Quote(string v) {
      StringBuilder b=new StringBuilder(); b.Append('"'); int slashes=0;
      foreach(char c in v) { if(c=='\\'){slashes++;continue;} if(c=='"'){b.Append('\\',slashes*2+1);b.Append('"');slashes=0;continue;} b.Append('\\',slashes);slashes=0;b.Append(c); }
      b.Append('\\',slashes*2); b.Append('"'); return b.ToString();
    }
    public static string GetProfileFolder(string name) {
      IntPtr sid=IntPtr.Zero, folder=IntPtr.Zero;
      int hr=DeriveAppContainerSidFromAppContainerName(name,out sid);
      if(hr<0 || sid==IntPtr.Zero) throw new InvalidOperationException("APPCONTAINER_PROFILE_SID_UNAVAILABLE");
      try {
        string sidText=SidText(sid);
        hr=GetAppContainerFolderPath(sidText,out folder);
        if(hr<0 || folder==IntPtr.Zero) throw new InvalidOperationException("APPCONTAINER_PROFILE_FOLDER_UNAVAILABLE");
        try { return sidText+"|"+Marshal.PtrToStringUni(folder); }
        finally { CoTaskMemFree(folder); }
      } finally { FreeSid(sid); }
    }
    public static string Launch(string name,string node,string worker,string cwd,string envBlock,out IntPtr processHandle,out IntPtr threadHandle,out uint processId) {
      processHandle=IntPtr.Zero; threadHandle=IntPtr.Zero; processId=0;
      IntPtr sid=IntPtr.Zero, attrs=IntPtr.Zero, cap=IntPtr.Zero, handlesPtr=IntPtr.Zero, env=IntPtr.Zero;
      ProcessInformation pi=new ProcessInformation();
      try {
        int hr=DeriveAppContainerSidFromAppContainerName(name,out sid);
        if(hr<0 || sid==IntPtr.Zero) throw new InvalidOperationException("APPCONTAINER_PROFILE_SID_UNAVAILABLE");
        string sidText=SidText(sid);
        IntPtr stdin=GetStdHandle(-10), stdout=GetStdHandle(-11), stderr=GetStdHandle(-12);
        if(stdin==IntPtr.Zero || stdout==IntPtr.Zero || stderr==IntPtr.Zero ||
           stdin==new IntPtr(-1) || stdout==new IntPtr(-1) || stderr==new IntPtr(-1))
          throw new InvalidOperationException("APPCONTAINER_CONTROL_HANDLES_UNAVAILABLE");
        uint stdinType=GetFileType(stdin), stdoutType=GetFileType(stdout), stderrType=GetFileType(stderr);
        Console.Out.WriteLine("__JBQA_PHASE__ STDIO_HANDLES_READY");
        Console.Error.WriteLine("[JBQA_APPCONTAINER_PHASE] STDIO_TYPES_" +
          stdinType.ToString() + "_" + stdoutType.ToString() + "_" + stderrType.ToString());
        IntPtr size=IntPtr.Zero; InitializeProcThreadAttributeList(IntPtr.Zero,2,0,ref size);
        if(size==IntPtr.Zero) throw Fail("InitializeProcThreadAttributeList(size)");
        attrs=Marshal.AllocHGlobal(size);
        if(!InitializeProcThreadAttributeList(attrs,2,0,ref size)) throw Fail("InitializeProcThreadAttributeList");
        SecurityCapabilities sc=new SecurityCapabilities(); sc.AppContainerSid=sid; sc.Capabilities=IntPtr.Zero; sc.CapabilityCount=0; sc.Reserved=0;
        cap=Marshal.AllocHGlobal(Marshal.SizeOf(typeof(SecurityCapabilities))); Marshal.StructureToPtr(sc,cap,false);
        if(!UpdateProcThreadAttribute(attrs,0,new IntPtr(SECURITY_CAPABILITIES),cap,(UIntPtr)Marshal.SizeOf(typeof(SecurityCapabilities)),IntPtr.Zero,IntPtr.Zero))
          throw Fail("UpdateProcThreadAttribute(SecurityCapabilities)");
        IntPtr[] list=new IntPtr[]{stdin,stdout,stderr}; handlesPtr=Marshal.AllocHGlobal(IntPtr.Size*3);
        for(int i=0;i<3;i++) Marshal.WriteIntPtr(handlesPtr,i*IntPtr.Size,list[i]);
        if(!UpdateProcThreadAttribute(attrs,0,new IntPtr(HANDLE_LIST),handlesPtr,(UIntPtr)(IntPtr.Size*3),IntPtr.Zero,IntPtr.Zero))
          throw Fail("UpdateProcThreadAttribute(HandleList)");
        StartupInfoEx si=new StartupInfoEx(); si.StartupInfo.cb=(uint)Marshal.SizeOf(typeof(StartupInfoEx));
        si.StartupInfo.dwFlags=STARTF_USESTDHANDLES; si.StartupInfo.hStdInput=stdin; si.StartupInfo.hStdOutput=stdout; si.StartupInfo.hStdError=stderr; si.lpAttributeList=attrs;
        env=Marshal.StringToHGlobalUni(envBlock);
        StringBuilder cmd=new StringBuilder(Quote(node)+" "+Quote(worker));
        if(!CreateProcess(node,cmd,IntPtr.Zero,IntPtr.Zero,true,
          EXTENDED_STARTUPINFO_PRESENT|CREATE_SUSPENDED|CREATE_UNICODE_ENVIRONMENT|CREATE_NO_WINDOW,
          env,cwd,ref si,out pi)) throw Fail("CreateProcess(AppContainer)");
        IntPtr token; if(!OpenProcessToken(pi.hProcess,TOKEN_QUERY,out token)) throw Fail("OpenProcessToken(AppContainer)");
        try {
          int isApp=TokenInt(token,TokenIsAppContainer), capCount=TokenInt(token,TokenCapabilities);
          string actualSid=TokenSid(token); bool inJob;
          if(!IsProcessInJob(pi.hProcess,IntPtr.Zero,out inJob)) throw Fail("IsProcessInJob(AppContainer)");
          if(isApp!=1 || actualSid!=sidText || capCount!=0 || !inJob)
            throw new InvalidOperationException("APPCONTAINER_TOKEN_OR_JOB_VERIFICATION_FAILED");
        } finally { CloseHandle(token); }
        if(ResumeThread(pi.hThread)==0xFFFFFFFF) throw Fail("ResumeThread(AppContainer)");
        processHandle=pi.hProcess; threadHandle=pi.hThread; processId=pi.dwProcessId;
        pi.hProcess=IntPtr.Zero; pi.hThread=IntPtr.Zero;
        return sidText;
      } catch {
        if(pi.hProcess!=IntPtr.Zero){try{TerminateProcess(pi.hProcess,0xE0000001);}catch{} CloseHandle(pi.hProcess);}
        if(pi.hThread!=IntPtr.Zero) CloseHandle(pi.hThread);
        throw;
      } finally {
        if(attrs!=IntPtr.Zero){try{DeleteProcThreadAttributeList(attrs);}catch{} Marshal.FreeHGlobal(attrs);}
        if(cap!=IntPtr.Zero) Marshal.FreeHGlobal(cap);
        if(handlesPtr!=IntPtr.Zero) Marshal.FreeHGlobal(handlesPtr);
        if(env!=IntPtr.Zero) Marshal.FreeHGlobal(env);
        if(sid!=IntPtr.Zero) FreeSid(sid);
      }
    }
    public static uint WaitAndClose(IntPtr p,IntPtr t) {
      if(WaitForSingleObject(p,0xFFFFFFFF)!=0) throw Fail("WaitForSingleObject(AppContainer)");
      uint exit; if(!GetExitCodeProcess(p,out exit)) throw Fail("GetExitCodeProcess(AppContainer)");
      CloseHandle(p); CloseHandle(t); return exit;
    }
  }
}
'@
try {
  Add-Type -TypeDefinition $source -Language CSharp -ErrorAction Stop
} catch {
  Write-AppContainerFailure "JBQA_APPCONTAINER_COMPILE_FAILED" $_
  exit 1
}
$profileName = [string]$cfg.profileName
$processHandle = [IntPtr]::Zero
$threadHandle = [IntPtr]::Zero
$processId = [uint32]0
$finalExitCode = 1
try {
  $profileInfo = [JBQAAppContainer.Native]::GetProfileFolder($profileName)
  $separator = $profileInfo.IndexOf('|')
  if($separator -lt 1) { throw new InvalidOperationException("APPCONTAINER_PROFILE_INFO_INVALID") }
  $sidText = $profileInfo.Substring(0,$separator)
  $profileRoot = [System.IO.Path]::GetFullPath([string]$cfg.profileRoot).TrimEnd('\')
  $nativeProfileRoot = [System.IO.Path]::GetFullPath($profileInfo.Substring($separator + 1)).TrimEnd('\')
  if(-not [string]::Equals($profileRoot,$nativeProfileRoot,[StringComparison]::OrdinalIgnoreCase)) {
    throw new InvalidOperationException("APPCONTAINER_PROFILE_FOLDER_MISMATCH")
  }
  $profilePrefix = $profileRoot + [System.IO.Path]::DirectorySeparatorChar
  foreach($candidate in @([string]$cfg.executionRoot,[string]$cfg.workspaceRoot,[string]$cfg.nodeRoot,[string]$cfg.bootstrapRoot,[string]$cfg.scratchRoot)) {
    $candidatePath = [System.IO.Path]::GetFullPath($candidate)
    if(-not $candidatePath.StartsWith($profilePrefix,[StringComparison]::OrdinalIgnoreCase)) {
      throw new InvalidOperationException("APPCONTAINER_STAGING_OUTSIDE_PROFILE")
    }
  }
  Write-AppContainerPhase "PROFILE_PATH_VERIFIED"
  $sid = [System.Security.Principal.SecurityIdentifier]::new($sidText)
  $inherit = [System.Security.AccessControl.InheritanceFlags]::ContainerInherit -bor [System.Security.AccessControl.InheritanceFlags]::ObjectInherit
  $propagation = [System.Security.AccessControl.PropagationFlags]::None
  $allowRead = [System.Security.AccessControl.FileSystemAccessRule]::new($sid,[System.Security.AccessControl.FileSystemRights]::ReadAndExecute,$inherit,$propagation,[System.Security.AccessControl.AccessControlType]::Allow)
  $denyWrite = [System.Security.AccessControl.FileSystemRights]::Write -bor [System.Security.AccessControl.FileSystemRights]::Delete -bor [System.Security.AccessControl.FileSystemRights]::DeleteSubdirectoriesAndFiles -bor [System.Security.AccessControl.FileSystemRights]::ChangePermissions -bor [System.Security.AccessControl.FileSystemRights]::TakeOwnership
  $denyModule = [System.Security.AccessControl.FileSystemAccessRule]::new($sid,$denyWrite,$inherit,$propagation,[System.Security.AccessControl.AccessControlType]::Deny)
  Write-AppContainerPhase "ACL_ROOT_START"
  $rootAcl = Get-Acl -LiteralPath ([string]$cfg.executionRoot)
  # Grant explicit traversal/read/execute at the execution root. The
  # AppContainer must traverse this parent before it can reach the individually
  # allow-listed runtime, bootstrap and workspace directories below it.
  $allowExecutionRoot = [System.Security.AccessControl.FileSystemAccessRule]::new(
    $sid,
    [System.Security.AccessControl.FileSystemRights]::ReadAndExecute,
    [System.Security.AccessControl.InheritanceFlags]::None,
    [System.Security.AccessControl.PropagationFlags]::None,
    [System.Security.AccessControl.AccessControlType]::Allow
  )
  $denyRootWrite = [System.Security.AccessControl.FileSystemAccessRule]::new(
    $sid,
    [System.Security.AccessControl.FileSystemRights]::Write -bor
      [System.Security.AccessControl.FileSystemRights]::Delete -bor
      [System.Security.AccessControl.FileSystemRights]::DeleteSubdirectoriesAndFiles -bor
      [System.Security.AccessControl.FileSystemRights]::ChangePermissions -bor
      [System.Security.AccessControl.FileSystemRights]::TakeOwnership,
    [System.Security.AccessControl.InheritanceFlags]::None,
    [System.Security.AccessControl.PropagationFlags]::None,
    [System.Security.AccessControl.AccessControlType]::Deny
  )
  $rootAcl.AddAccessRule($allowExecutionRoot)
  $rootAcl.AddAccessRule($denyRootWrite)
  Set-Acl -LiteralPath ([string]$cfg.executionRoot) -AclObject $rootAcl
  Write-AppContainerPhase "ACL_ROOT_READY"
  $readOnlyIndex = 0
  foreach($readOnlyPath in @([string]$cfg.workspaceRoot,[string]$cfg.nodeRoot,[string]$cfg.bootstrapRoot)) {
    $readOnlyIndex++
    Write-AppContainerPhase ("ACL_READONLY_START_" + [string]$readOnlyIndex)
    $acl = Get-Acl -LiteralPath $readOnlyPath
    $acl.AddAccessRule($allowRead)
    $acl.AddAccessRule($denyModule)
    Set-Acl -LiteralPath $readOnlyPath -AclObject $acl
    Write-AppContainerPhase ("ACL_READONLY_READY_" + [string]$readOnlyIndex)
  }
  Write-AppContainerPhase "ACL_SCRATCH_START"
  $scratchAcl = Get-Acl -LiteralPath ([string]$cfg.scratchRoot)
  $allowScratch = [System.Security.AccessControl.FileSystemAccessRule]::new($sid,[System.Security.AccessControl.FileSystemRights]::Modify,$inherit,$propagation,[System.Security.AccessControl.AccessControlType]::Allow)
  $scratchAcl.AddAccessRule($allowScratch)
  Set-Acl -LiteralPath ([string]$cfg.scratchRoot) -AclObject $scratchAcl
  Write-AppContainerPhase "ACL_READY"

  Write-AppContainerPhase "ACL_SCRATCH_READY"
  $pairs = @(
    "APPDATA=$($cfg.scratchRoot)","HOME=$($cfg.scratchRoot)","LOCALAPPDATA=$($cfg.profileRoot)",
    "PATH=$($cfg.nodeRoot)","SystemDrive=$([System.IO.Path]::GetPathRoot($env:SystemRoot).TrimEnd('\'))",
    "SystemRoot=$env:SystemRoot","TEMP=$($cfg.scratchRoot)","TMP=$($cfg.scratchRoot)",
    "TMPDIR=$($cfg.scratchRoot)","USERPROFILE=$($cfg.profileRoot)","WINDIR=$env:SystemRoot",
    "JBQA_APP_CONTAINER_STDIO=1","JBQA_APP_CONTAINER_DIAGNOSTIC_CONTROL=1",
    "JBQA_APP_CONTAINER_TOKEN_VERIFIED=1",
    "JBQA_APP_CONTAINER_SID=$sidText","JBQA_APP_CONTAINER_CAPABILITY_COUNT=0",
    "JBQA_APP_CONTAINER_WORKSPACE_ROOT=$($cfg.workspaceRoot)",
    "JBQA_APP_CONTAINER_SCRATCH_ROOT=$($cfg.scratchRoot)",
    "JBQA_APP_CONTAINER_ORIGINAL_ROOT=$($cfg.originalModuleRoot)",
    "JBQA_APP_CONTAINER_ORIGINAL_MODULE=$($cfg.originalModulePath)",
    "JBQA_APP_CONTAINER_HOST_PID=$($cfg.hostPid)",
    "JBQA_APP_CONTAINER_NETWORK_PROBE_PORT=$($cfg.networkProbePort)"
  ) | Sort-Object
  $environmentBlock = [string]::Join([char]0,$pairs) + [char]0 + [char]0
  Write-AppContainerPhase "WORKER_CREATE_REQUESTED"
  $sidText = [JBQAAppContainer.Native]::Launch(
    $profileName,[string]$cfg.nodeExecutable,[string]$cfg.workerScript,
    [string]$cfg.workspaceCwd,$environmentBlock,
    [ref]$processHandle,[ref]$threadHandle,[ref]$processId
  )
  Write-AppContainerPhase "WORKER_RESUMED"
  $exitCode = [JBQAAppContainer.Native]::WaitAndClose($processHandle,$threadHandle)
  Write-AppContainerPhase ("WORKER_EXIT_CODE_" + [string][int]$exitCode)
  $processHandle = [IntPtr]::Zero
  $threadHandle = [IntPtr]::Zero
  $finalExitCode = [int]$exitCode
} catch {
  Write-AppContainerFailure "JBQA_APPCONTAINER_FAILURE" $_
  $finalExitCode = 1
} finally {
  if($processHandle -ne [IntPtr]::Zero) { try { [JBQAAppContainer.Native]::WaitAndClose($processHandle,$threadHandle) | Out-Null } catch {} }
}
exit $finalExitCode
) {
    [Console]::Out.WriteLine('__JBQA_PHASE__ ' + $phase)
    [Console]::Error.WriteLine('[JBQA_APPCONTAINER_PHASE] ' + $phase)
  }
}
[Console]::Error.WriteLine("[JBQA_APPCONTAINER_PHASE] SCRIPT_START")
try {
  $configBytes = [Convert]::FromBase64String($env:JBQA_APPCONTAINER_CONFIG_B64)
  [Console]::Error.WriteLine("[JBQA_APPCONTAINER_PHASE] CONFIG_DECODED bytes=" + $configBytes.Length)
  $configJson = [System.Text.Encoding]::UTF8.GetString($configBytes)
  [Console]::Error.WriteLine("[JBQA_APPCONTAINER_PHASE] CONFIG_UTF8_READY")
  $cfg = $configJson | ConvertFrom-Json
  [Console]::Error.WriteLine("[JBQA_APPCONTAINER_PHASE] CONFIG_PARSED")
} catch {
  $typeName = $_.Exception.GetType().Name
  [Console]::Error.WriteLine("[JBQA_APPCONTAINER_CONFIG_FAILED] " + $typeName)
  exit 1
}
function Write-AppContainerFailure([string]$label, $record) {
  $exception = $record.Exception
  $hrValue = ([int64]$exception.HResult) -band 4294967295L
  $hrText = '0x{0:X8}' -f $hrValue
  $lineNumber = if ($record.InvocationInfo) { [int]$record.InvocationInfo.ScriptLineNumber } else { 0 }
  $innerTypes = @()
  $nativeCode = "none"
  $cursor = $exception
  for ($depth = 0; $depth -lt 4 -and $null -ne $cursor.InnerException; $depth++) {
    $cursor = $cursor.InnerException
    $innerTypes += $cursor.GetType().Name
    if ($cursor -is [System.ComponentModel.Win32Exception]) {
      $nativeCode = [string]$cursor.NativeErrorCode
    }
  }
  $innerChain = if ($innerTypes.Count) { [string]::Join(">", $innerTypes) } else { "none" }
  [Console]::Error.WriteLine("[" + $label + "] " + $exception.GetType().Name +
    " " + $hrText + " line=" + $lineNumber + " inner=" + $innerChain +
    " win32=" + $nativeCode)
}
$source = @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;
namespace JBQAAppContainer {
  [StructLayout(LayoutKind.Sequential)] public struct SecurityCapabilities {
    public IntPtr AppContainerSid; public IntPtr Capabilities; public uint CapabilityCount; public uint Reserved;
  }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] public struct StartupInfo {
    public uint cb; public string lpReserved; public string lpDesktop; public string lpTitle;
    public uint dwX; public uint dwY; public uint dwXSize; public uint dwYSize;
    public uint dwXCountChars; public uint dwYCountChars; public uint dwFillAttribute; public uint dwFlags;
    public ushort wShowWindow; public ushort cbReserved2; public IntPtr lpReserved2;
    public IntPtr hStdInput; public IntPtr hStdOutput; public IntPtr hStdError;
  }
  [StructLayout(LayoutKind.Sequential)] public struct StartupInfoEx { public StartupInfo StartupInfo; public IntPtr lpAttributeList; }
  [StructLayout(LayoutKind.Sequential)] public struct ProcessInformation {
    public IntPtr hProcess; public IntPtr hThread; public uint dwProcessId; public uint dwThreadId;
  }
  public static class Native {
    const int HANDLE_LIST = 0x00020002, SECURITY_CAPABILITIES = 0x00020009;
    const uint EXTENDED_STARTUPINFO_PRESENT = 0x00080000, CREATE_SUSPENDED = 4,
      CREATE_UNICODE_ENVIRONMENT = 0x400, CREATE_NO_WINDOW = 0x08000000,
      STARTF_USESTDHANDLES = 0x100, TOKEN_QUERY = 8;
    const int TokenIsAppContainer = 29, TokenCapabilities = 30, TokenAppContainerSid = 31;
    [DllImport("userenv.dll", CharSet=CharSet.Unicode, ExactSpelling=true)] static extern int DeriveAppContainerSidFromAppContainerName(string n,out IntPtr sid);
    [DllImport("userenv.dll", CharSet=CharSet.Unicode, ExactSpelling=true)] static extern int GetAppContainerFolderPath(string sid,out IntPtr folder);
    [DllImport("ole32.dll", ExactSpelling=true)] static extern void CoTaskMemFree(IntPtr value);
    [DllImport("kernel32.dll", SetLastError=true)] static extern IntPtr GetStdHandle(int n);
    [DllImport("kernel32.dll", SetLastError=true)] static extern uint GetFileType(IntPtr h);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool InitializeProcThreadAttributeList(IntPtr p,int c,int f,ref IntPtr s);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool UpdateProcThreadAttribute(IntPtr p,uint f,IntPtr a,IntPtr v,UIntPtr s,IntPtr old,IntPtr ret);
    [DllImport("kernel32.dll")] static extern void DeleteProcThreadAttributeList(IntPtr p);
    [DllImport("kernel32.dll", EntryPoint="CreateProcessW", CharSet=CharSet.Unicode, ExactSpelling=true, SetLastError=true)] static extern bool CreateProcess(string app,StringBuilder cmd,IntPtr pa,IntPtr ta,bool inherit,uint flags,IntPtr env,string cwd,ref StartupInfoEx si,out ProcessInformation pi);
    [DllImport("advapi32.dll", SetLastError=true)] static extern bool OpenProcessToken(IntPtr p,uint access,out IntPtr token);
    [DllImport("advapi32.dll", SetLastError=true)] static extern bool GetTokenInformation(IntPtr t,int cls,IntPtr b,int len,out int returned);
    [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern bool ConvertSidToStringSid(IntPtr sid,out IntPtr text);
    [DllImport("kernel32.dll", SetLastError=true)] static extern IntPtr LocalFree(IntPtr p);
    [DllImport("advapi32.dll", ExactSpelling=true, SetLastError=true)] static extern IntPtr FreeSid(IntPtr p);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool IsProcessInJob(IntPtr p,IntPtr j,out bool result);
    [DllImport("kernel32.dll", SetLastError=true)] static extern uint ResumeThread(IntPtr t);
    [DllImport("kernel32.dll", SetLastError=true)] static extern uint WaitForSingleObject(IntPtr h,uint ms);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool GetExitCodeProcess(IntPtr p,out uint code);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool CloseHandle(IntPtr h);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool TerminateProcess(IntPtr p,uint code);
    static Exception Fail(string op) { return new Win32Exception(Marshal.GetLastWin32Error(),op); }
    static string SidText(IntPtr sid) {
      IntPtr p; if(!ConvertSidToStringSid(sid,out p)) throw Fail("ConvertSidToStringSid");
      try { return Marshal.PtrToStringUni(p); } finally { LocalFree(p); }
    }
    static int TokenInt(IntPtr token,int cls) {
      IntPtr b=Marshal.AllocHGlobal(4096);
      try { int n; if(!GetTokenInformation(token,cls,b,4096,out n)) throw Fail("GetTokenInformation"); return Marshal.ReadInt32(b); }
      finally { Marshal.FreeHGlobal(b); }
    }
    static string TokenSid(IntPtr token) {
      IntPtr b=Marshal.AllocHGlobal(4096);
      try { int n; if(!GetTokenInformation(token,TokenAppContainerSid,b,4096,out n)) throw Fail("GetTokenInformation(AppContainerSid)");
        IntPtr sid=Marshal.ReadIntPtr(b); if(sid==IntPtr.Zero) throw new InvalidOperationException("APPCONTAINER_SID_MISSING"); return SidText(sid); }
      finally { Marshal.FreeHGlobal(b); }
    }
    static string Quote(string v) {
      StringBuilder b=new StringBuilder(); b.Append('"'); int slashes=0;
      foreach(char c in v) { if(c=='\\'){slashes++;continue;} if(c=='"'){b.Append('\\',slashes*2+1);b.Append('"');slashes=0;continue;} b.Append('\\',slashes);slashes=0;b.Append(c); }
      b.Append('\\',slashes*2); b.Append('"'); return b.ToString();
    }
    public static string GetProfileFolder(string name) {
      IntPtr sid=IntPtr.Zero, folder=IntPtr.Zero;
      int hr=DeriveAppContainerSidFromAppContainerName(name,out sid);
      if(hr<0 || sid==IntPtr.Zero) throw new InvalidOperationException("APPCONTAINER_PROFILE_SID_UNAVAILABLE");
      try {
        string sidText=SidText(sid);
        hr=GetAppContainerFolderPath(sidText,out folder);
        if(hr<0 || folder==IntPtr.Zero) throw new InvalidOperationException("APPCONTAINER_PROFILE_FOLDER_UNAVAILABLE");
        try { return sidText+"|"+Marshal.PtrToStringUni(folder); }
        finally { CoTaskMemFree(folder); }
      } finally { FreeSid(sid); }
    }
    public static string Launch(string name,string node,string worker,string cwd,string envBlock,out IntPtr processHandle,out IntPtr threadHandle,out uint processId) {
      processHandle=IntPtr.Zero; threadHandle=IntPtr.Zero; processId=0;
      IntPtr sid=IntPtr.Zero, attrs=IntPtr.Zero, cap=IntPtr.Zero, handlesPtr=IntPtr.Zero, env=IntPtr.Zero;
      ProcessInformation pi=new ProcessInformation();
      try {
        int hr=DeriveAppContainerSidFromAppContainerName(name,out sid);
        if(hr<0 || sid==IntPtr.Zero) throw new InvalidOperationException("APPCONTAINER_PROFILE_SID_UNAVAILABLE");
        string sidText=SidText(sid);
        IntPtr stdin=GetStdHandle(-10), stdout=GetStdHandle(-11), stderr=GetStdHandle(-12);
        if(stdin==IntPtr.Zero || stdout==IntPtr.Zero || stderr==IntPtr.Zero ||
           stdin==new IntPtr(-1) || stdout==new IntPtr(-1) || stderr==new IntPtr(-1))
          throw new InvalidOperationException("APPCONTAINER_CONTROL_HANDLES_UNAVAILABLE");
        uint stdinType=GetFileType(stdin), stdoutType=GetFileType(stdout), stderrType=GetFileType(stderr);
        Console.Error.WriteLine("[JBQA_APPCONTAINER_PHASE] STDIO_TYPES_" +
          stdinType.ToString() + "_" + stdoutType.ToString() + "_" + stderrType.ToString());
        IntPtr size=IntPtr.Zero; InitializeProcThreadAttributeList(IntPtr.Zero,2,0,ref size);
        if(size==IntPtr.Zero) throw Fail("InitializeProcThreadAttributeList(size)");
        attrs=Marshal.AllocHGlobal(size);
        if(!InitializeProcThreadAttributeList(attrs,2,0,ref size)) throw Fail("InitializeProcThreadAttributeList");
        SecurityCapabilities sc=new SecurityCapabilities(); sc.AppContainerSid=sid; sc.Capabilities=IntPtr.Zero; sc.CapabilityCount=0; sc.Reserved=0;
        cap=Marshal.AllocHGlobal(Marshal.SizeOf(typeof(SecurityCapabilities))); Marshal.StructureToPtr(sc,cap,false);
        if(!UpdateProcThreadAttribute(attrs,0,new IntPtr(SECURITY_CAPABILITIES),cap,(UIntPtr)Marshal.SizeOf(typeof(SecurityCapabilities)),IntPtr.Zero,IntPtr.Zero))
          throw Fail("UpdateProcThreadAttribute(SecurityCapabilities)");
        IntPtr[] list=new IntPtr[]{stdin,stdout,stderr}; handlesPtr=Marshal.AllocHGlobal(IntPtr.Size*3);
        for(int i=0;i<3;i++) Marshal.WriteIntPtr(handlesPtr,i*IntPtr.Size,list[i]);
        if(!UpdateProcThreadAttribute(attrs,0,new IntPtr(HANDLE_LIST),handlesPtr,(UIntPtr)(IntPtr.Size*3),IntPtr.Zero,IntPtr.Zero))
          throw Fail("UpdateProcThreadAttribute(HandleList)");
        StartupInfoEx si=new StartupInfoEx(); si.StartupInfo.cb=(uint)Marshal.SizeOf(typeof(StartupInfoEx));
        si.StartupInfo.dwFlags=STARTF_USESTDHANDLES; si.StartupInfo.hStdInput=stdin; si.StartupInfo.hStdOutput=stdout; si.StartupInfo.hStdError=stderr; si.lpAttributeList=attrs;
        env=Marshal.StringToHGlobalUni(envBlock);
        StringBuilder cmd=new StringBuilder(Quote(node)+" "+Quote(worker));
        if(!CreateProcess(node,cmd,IntPtr.Zero,IntPtr.Zero,true,
          EXTENDED_STARTUPINFO_PRESENT|CREATE_SUSPENDED|CREATE_UNICODE_ENVIRONMENT|CREATE_NO_WINDOW,
          env,cwd,ref si,out pi)) throw Fail("CreateProcess(AppContainer)");
        IntPtr token; if(!OpenProcessToken(pi.hProcess,TOKEN_QUERY,out token)) throw Fail("OpenProcessToken(AppContainer)");
        try {
          int isApp=TokenInt(token,TokenIsAppContainer), capCount=TokenInt(token,TokenCapabilities);
          string actualSid=TokenSid(token); bool inJob;
          if(!IsProcessInJob(pi.hProcess,IntPtr.Zero,out inJob)) throw Fail("IsProcessInJob(AppContainer)");
          if(isApp!=1 || actualSid!=sidText || capCount!=0 || !inJob)
            throw new InvalidOperationException("APPCONTAINER_TOKEN_OR_JOB_VERIFICATION_FAILED");
        } finally { CloseHandle(token); }
        if(ResumeThread(pi.hThread)==0xFFFFFFFF) throw Fail("ResumeThread(AppContainer)");
        processHandle=pi.hProcess; threadHandle=pi.hThread; processId=pi.dwProcessId;
        pi.hProcess=IntPtr.Zero; pi.hThread=IntPtr.Zero;
        return sidText;
      } catch {
        if(pi.hProcess!=IntPtr.Zero){try{TerminateProcess(pi.hProcess,0xE0000001);}catch{} CloseHandle(pi.hProcess);}
        if(pi.hThread!=IntPtr.Zero) CloseHandle(pi.hThread);
        throw;
      } finally {
        if(attrs!=IntPtr.Zero){try{DeleteProcThreadAttributeList(attrs);}catch{} Marshal.FreeHGlobal(attrs);}
        if(cap!=IntPtr.Zero) Marshal.FreeHGlobal(cap);
        if(handlesPtr!=IntPtr.Zero) Marshal.FreeHGlobal(handlesPtr);
        if(env!=IntPtr.Zero) Marshal.FreeHGlobal(env);
        if(sid!=IntPtr.Zero) FreeSid(sid);
      }
    }
    public static uint WaitAndClose(IntPtr p,IntPtr t) {
      if(WaitForSingleObject(p,0xFFFFFFFF)!=0) throw Fail("WaitForSingleObject(AppContainer)");
      uint exit; if(!GetExitCodeProcess(p,out exit)) throw Fail("GetExitCodeProcess(AppContainer)");
      CloseHandle(p); CloseHandle(t); return exit;
    }
  }
}
'@
try {
  Add-Type -TypeDefinition $source -Language CSharp -ErrorAction Stop
} catch {
  Write-AppContainerFailure "JBQA_APPCONTAINER_COMPILE_FAILED" $_
  exit 1
}
$profileName = [string]$cfg.profileName
$processHandle = [IntPtr]::Zero
$threadHandle = [IntPtr]::Zero
$processId = [uint32]0
$finalExitCode = 1
try {
  $profileInfo = [JBQAAppContainer.Native]::GetProfileFolder($profileName)
  $separator = $profileInfo.IndexOf('|')
  if($separator -lt 1) { throw new InvalidOperationException("APPCONTAINER_PROFILE_INFO_INVALID") }
  $sidText = $profileInfo.Substring(0,$separator)
  $profileRoot = [System.IO.Path]::GetFullPath([string]$cfg.profileRoot).TrimEnd('\')
  $nativeProfileRoot = [System.IO.Path]::GetFullPath($profileInfo.Substring($separator + 1)).TrimEnd('\')
  if(-not [string]::Equals($profileRoot,$nativeProfileRoot,[StringComparison]::OrdinalIgnoreCase)) {
    throw new InvalidOperationException("APPCONTAINER_PROFILE_FOLDER_MISMATCH")
  }
  $profilePrefix = $profileRoot + [System.IO.Path]::DirectorySeparatorChar
  foreach($candidate in @([string]$cfg.executionRoot,[string]$cfg.workspaceRoot,[string]$cfg.nodeRoot,[string]$cfg.bootstrapRoot,[string]$cfg.scratchRoot)) {
    $candidatePath = [System.IO.Path]::GetFullPath($candidate)
    if(-not $candidatePath.StartsWith($profilePrefix,[StringComparison]::OrdinalIgnoreCase)) {
      throw new InvalidOperationException("APPCONTAINER_STAGING_OUTSIDE_PROFILE")
    }
  }
  [Console]::Error.WriteLine("[JBQA_APPCONTAINER_PHASE] PROFILE_PATH_VERIFIED")
  $sid = [System.Security.Principal.SecurityIdentifier]::new($sidText)
  $inherit = [System.Security.AccessControl.InheritanceFlags]::ContainerInherit -bor [System.Security.AccessControl.InheritanceFlags]::ObjectInherit
  $propagation = [System.Security.AccessControl.PropagationFlags]::None
  $allowRead = [System.Security.AccessControl.FileSystemAccessRule]::new($sid,[System.Security.AccessControl.FileSystemRights]::ReadAndExecute,$inherit,$propagation,[System.Security.AccessControl.AccessControlType]::Allow)
  $denyWrite = [System.Security.AccessControl.FileSystemRights]::Write -bor [System.Security.AccessControl.FileSystemRights]::Delete -bor [System.Security.AccessControl.FileSystemRights]::DeleteSubdirectoriesAndFiles -bor [System.Security.AccessControl.FileSystemRights]::ChangePermissions -bor [System.Security.AccessControl.FileSystemRights]::TakeOwnership
  $denyModule = [System.Security.AccessControl.FileSystemAccessRule]::new($sid,$denyWrite,$inherit,$propagation,[System.Security.AccessControl.AccessControlType]::Deny)
  [Console]::Error.WriteLine("[JBQA_APPCONTAINER_PHASE] ACL_ROOT_START")
  $rootAcl = Get-Acl -LiteralPath ([string]$cfg.executionRoot)
  # Grant explicit traversal/read/execute at the execution root. The
  # AppContainer must traverse this parent before it can reach the individually
  # allow-listed runtime, bootstrap and workspace directories below it.
  $allowExecutionRoot = [System.Security.AccessControl.FileSystemAccessRule]::new(
    $sid,
    [System.Security.AccessControl.FileSystemRights]::ReadAndExecute,
    [System.Security.AccessControl.InheritanceFlags]::None,
    [System.Security.AccessControl.PropagationFlags]::None,
    [System.Security.AccessControl.AccessControlType]::Allow
  )
  $denyRootWrite = [System.Security.AccessControl.FileSystemAccessRule]::new(
    $sid,
    [System.Security.AccessControl.FileSystemRights]::Write -bor
      [System.Security.AccessControl.FileSystemRights]::Delete -bor
      [System.Security.AccessControl.FileSystemRights]::DeleteSubdirectoriesAndFiles -bor
      [System.Security.AccessControl.FileSystemRights]::ChangePermissions -bor
      [System.Security.AccessControl.FileSystemRights]::TakeOwnership,
    [System.Security.AccessControl.InheritanceFlags]::None,
    [System.Security.AccessControl.PropagationFlags]::None,
    [System.Security.AccessControl.AccessControlType]::Deny
  )
  $rootAcl.AddAccessRule($allowExecutionRoot)
  $rootAcl.AddAccessRule($denyRootWrite)
  Set-Acl -LiteralPath ([string]$cfg.executionRoot) -AclObject $rootAcl
  [Console]::Error.WriteLine("[JBQA_APPCONTAINER_PHASE] ACL_ROOT_READY")
  $readOnlyIndex = 0
  foreach($readOnlyPath in @([string]$cfg.workspaceRoot,[string]$cfg.nodeRoot,[string]$cfg.bootstrapRoot)) {
    $readOnlyIndex++
    [Console]::Error.WriteLine("[JBQA_APPCONTAINER_PHASE] ACL_READONLY_START_" + [string]$readOnlyIndex)
    $acl = Get-Acl -LiteralPath $readOnlyPath
    $acl.AddAccessRule($allowRead)
    $acl.AddAccessRule($denyModule)
    Set-Acl -LiteralPath $readOnlyPath -AclObject $acl
    [Console]::Error.WriteLine("[JBQA_APPCONTAINER_PHASE] ACL_READONLY_READY_" + [string]$readOnlyIndex)
  }
  [Console]::Error.WriteLine("[JBQA_APPCONTAINER_PHASE] ACL_SCRATCH_START")
  $scratchAcl = Get-Acl -LiteralPath ([string]$cfg.scratchRoot)
  $allowScratch = [System.Security.AccessControl.FileSystemAccessRule]::new($sid,[System.Security.AccessControl.FileSystemRights]::Modify,$inherit,$propagation,[System.Security.AccessControl.AccessControlType]::Allow)
  $scratchAcl.AddAccessRule($allowScratch)
  Set-Acl -LiteralPath ([string]$cfg.scratchRoot) -AclObject $scratchAcl
  [Console]::Error.WriteLine("[JBQA_APPCONTAINER_PHASE] ACL_READY")

  [Console]::Error.WriteLine("[JBQA_APPCONTAINER_PHASE] ACL_SCRATCH_READY")
  $pairs = @(
    "APPDATA=$($cfg.scratchRoot)","HOME=$($cfg.scratchRoot)","LOCALAPPDATA=$($cfg.profileRoot)",
    "PATH=$($cfg.nodeRoot)","SystemDrive=$([System.IO.Path]::GetPathRoot($env:SystemRoot).TrimEnd('\'))",
    "SystemRoot=$env:SystemRoot","TEMP=$($cfg.scratchRoot)","TMP=$($cfg.scratchRoot)",
    "TMPDIR=$($cfg.scratchRoot)","USERPROFILE=$($cfg.profileRoot)","WINDIR=$env:SystemRoot",
    "JBQA_APP_CONTAINER_STDIO=1","JBQA_APP_CONTAINER_TOKEN_VERIFIED=1",
    "JBQA_APP_CONTAINER_SID=$sidText","JBQA_APP_CONTAINER_CAPABILITY_COUNT=0",
    "JBQA_APP_CONTAINER_WORKSPACE_ROOT=$($cfg.workspaceRoot)",
    "JBQA_APP_CONTAINER_SCRATCH_ROOT=$($cfg.scratchRoot)",
    "JBQA_APP_CONTAINER_ORIGINAL_ROOT=$($cfg.originalModuleRoot)",
    "JBQA_APP_CONTAINER_ORIGINAL_MODULE=$($cfg.originalModulePath)",
    "JBQA_APP_CONTAINER_HOST_PID=$($cfg.hostPid)",
    "JBQA_APP_CONTAINER_NETWORK_PROBE_PORT=$($cfg.networkProbePort)"
  ) | Sort-Object
  $environmentBlock = [string]::Join([char]0,$pairs) + [char]0 + [char]0
  [Console]::Error.WriteLine("[JBQA_APPCONTAINER_PHASE] WORKER_CREATE_REQUESTED")
  $sidText = [JBQAAppContainer.Native]::Launch(
    $profileName,[string]$cfg.nodeExecutable,[string]$cfg.workerScript,
    [string]$cfg.workspaceCwd,$environmentBlock,
    [ref]$processHandle,[ref]$threadHandle,[ref]$processId
  )
  [Console]::Error.WriteLine("[JBQA_APPCONTAINER_PHASE] WORKER_RESUMED")
  $exitCode = [JBQAAppContainer.Native]::WaitAndClose($processHandle,$threadHandle)
  [Console]::Error.WriteLine("[JBQA_APPCONTAINER_PHASE] WORKER_EXIT_CODE_" + [string][int]$exitCode)
  $processHandle = [IntPtr]::Zero
  $threadHandle = [IntPtr]::Zero
  $finalExitCode = [int]$exitCode
} catch {
  Write-AppContainerFailure "JBQA_APPCONTAINER_FAILURE" $_
  $finalExitCode = 1
} finally {
  if($processHandle -ne [IntPtr]::Zero) { try { [JBQAAppContainer.Native]::WaitAndClose($processHandle,$threadHandle) | Out-Null } catch {} }
}
exit $finalExitCode
