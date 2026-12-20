$ErrorActionPreference = 'Stop'

$childWorker = @'
param([string]$ResultPath,[string]$SentinelPath,[string]$DeniedWritePath,[string]$ScratchPath,[int]$LoopbackPort)
$ErrorActionPreference = 'Stop'
$tokenSource = @"
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
public static class JBQAAppContainerToken {
  [DllImport("advapi32.dll", SetLastError=true)] public static extern bool OpenProcessToken(IntPtr process, UInt32 access, out IntPtr token);
  [DllImport("advapi32.dll", SetLastError=true)] public static extern bool GetTokenInformation(IntPtr token, int infoClass, IntPtr buffer, int length, out int returned);
  [DllImport("advapi32.dll", SetLastError=true)] public static extern bool ConvertSidToStringSid(IntPtr sid, out IntPtr stringSid);
  [DllImport("kernel32.dll")] public static extern IntPtr GetCurrentProcess();
  [DllImport("kernel32.dll")] public static extern IntPtr LocalFree(IntPtr memory);
  [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr handle);
  public static string ReadSid() {
    IntPtr token;
    if (!OpenProcessToken(GetCurrentProcess(), 0x0008, out token)) throw new Win32Exception(Marshal.GetLastWin32Error(), "OpenProcessToken failed");
    try {
      IntPtr flag = Marshal.AllocHGlobal(4);
      try {
        int returned;
        if (!GetTokenInformation(token, 29, flag, 4, out returned)) throw new Win32Exception(Marshal.GetLastWin32Error(), "TokenIsAppContainer query failed");
        if (Marshal.ReadInt32(flag) != 1) throw new Exception("Child process is not an AppContainer");
      } finally { Marshal.FreeHGlobal(flag); }
      IntPtr buffer = Marshal.AllocHGlobal(IntPtr.Size * 2);
      try {
        int returned;
        if (!GetTokenInformation(token, 31, buffer, IntPtr.Size * 2, out returned)) throw new Win32Exception(Marshal.GetLastWin32Error(), "TokenAppContainerSid query failed");
        IntPtr sid = Marshal.ReadIntPtr(buffer), text;
        if (sid == IntPtr.Zero || !ConvertSidToStringSid(sid, out text)) throw new Win32Exception(Marshal.GetLastWin32Error(), "AppContainer SID conversion failed");
        try { return Marshal.PtrToStringUni(text); } finally { LocalFree(text); }
      } finally { Marshal.FreeHGlobal(buffer); }
    } finally { CloseHandle(token); }
  }
}
"@
Add-Type -TypeDefinition $tokenSource -Language CSharp
$identitySid = [JBQAAppContainerToken]::ReadSid()
$fixtureContent = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'fixture-marker.txt'))
$hostReadDenied = $false
try { [void][IO.File]::ReadAllText($SentinelPath) } catch { $hostReadDenied = $true }
$hostWriteDenied = $false
try { [IO.File]::WriteAllText($DeniedWritePath, 'must-not-write') } catch { $hostWriteDenied = $true }
$fixtureWriteDenied = $false
try { [IO.File]::WriteAllText((Join-Path $PSScriptRoot 'must-not-write.txt'), 'must-not-write') } catch { $fixtureWriteDenied = $true }
$scratchFile = Join-Path $ScratchPath 'scratch-probe.txt'
[IO.File]::WriteAllText($scratchFile, 'scratch-write-allowed')
$scratchWriteAllowed = [IO.File]::ReadAllText($scratchFile) -eq 'scratch-write-allowed'
$networkDenied = $true
$client = New-Object System.Net.Sockets.TcpClient
try {
  $task = $client.ConnectAsync('127.0.0.1', [int]$LoopbackPort)
  if ($task.Wait(1200) -and $client.Connected) { $networkDenied = $false }
} catch { $networkDenied = $true } finally { $client.Close() }
$environmentSecretNotInherited = [Environment]::GetEnvironmentVariable('JBQA_HOST_SECRET') -eq $null
$report = [ordered]@{
  identityIsolated = ($identitySid -like 'S-1-15-2-*')
  appContainerSid = $identitySid
  fixtureReadAllowed = ($fixtureContent -eq 'fixture-read-allowed')
  fixtureWriteDenied = $fixtureWriteDenied
  hostSentinelReadDenied = $hostReadDenied
  hostWriteDenied = $hostWriteDenied
  scratchWriteAllowed = $scratchWriteAllowed
  hostLoopbackDenied = $networkDenied
  hostEnvironmentSecretNotInherited = $environmentSecretNotInherited
}
[IO.File]::WriteAllText($ResultPath, ($report | ConvertTo-Json -Compress))
if (-not ($report.identityIsolated -and $report.fixtureReadAllowed -and $report.fixtureWriteDenied -and $report.hostSentinelReadDenied -and $report.hostWriteDenied -and $report.scratchWriteAllowed -and $report.hostLoopbackDenied -and $report.hostEnvironmentSecretNotInherited)) { exit 77 }
exit 0
'@
[IO.File]::WriteAllText($env:JBQA_CHILD_SCRIPT, $childWorker)

$nativeSource = @'
using System;
using System.ComponentModel;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
namespace JBQANative {
  [StructLayout(LayoutKind.Sequential)] public struct SecurityCapabilities {
    public IntPtr AppContainerSid; public IntPtr Capabilities; public UInt32 CapabilityCount; public UInt32 Reserved;
  }
  [StructLayout(LayoutKind.Sequential)] public struct StartupInfo {
    public UInt32 cb; public IntPtr reserved; public IntPtr desktop; public IntPtr title;
    public UInt32 x; public UInt32 y; public UInt32 xSize; public UInt32 ySize;
    public UInt32 xCountChars; public UInt32 yCountChars; public UInt32 fillAttribute; public UInt32 flags;
    public UInt16 showWindow; public UInt16 reserved2; public IntPtr reserved2Pointer;
    public IntPtr stdInput; public IntPtr stdOutput; public IntPtr stdError;
  }
  [StructLayout(LayoutKind.Sequential)] public struct StartupInfoEx { public StartupInfo StartupInfo; public IntPtr AttributeList; }
  [StructLayout(LayoutKind.Sequential)] public struct ProcessInfo { public IntPtr Process; public IntPtr Thread; public UInt32 ProcessId; public UInt32 ThreadId; }
  public static class Native {
    [DllImport("userenv.dll", CharSet=CharSet.Unicode, PreserveSig=true)]
    private static extern int CreateAppContainerProfile(string name,string displayName,string description,IntPtr capabilities,UInt32 capabilityCount,out IntPtr sid);
    [DllImport("userenv.dll", CharSet=CharSet.Unicode, PreserveSig=true)]
    private static extern int DeleteAppContainerProfile(string name);
    [DllImport("advapi32.dll", SetLastError=true)] private static extern bool ConvertSidToStringSid(IntPtr sid,out IntPtr stringSid);
    [DllImport("advapi32.dll", SetLastError=true)] private static extern IntPtr FreeSid(IntPtr sid);
    [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)] private static extern bool ConvertStringSidToSid(string text,out IntPtr sid);
    [DllImport("kernel32.dll")] private static extern IntPtr LocalFree(IntPtr memory);
    [DllImport("kernel32.dll", SetLastError=true)] private static extern bool InitializeProcThreadAttributeList(IntPtr list,int count,int flags,ref IntPtr size);
    [DllImport("kernel32.dll", SetLastError=true)] private static extern bool UpdateProcThreadAttribute(IntPtr list,UInt32 flags,IntPtr attribute,IntPtr value,IntPtr size,IntPtr previous,IntPtr returned);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true, EntryPoint="CreateProcessW")]
    private static extern bool CreateProcess(string application,StringBuilder commandLine,IntPtr processAttributes,IntPtr threadAttributes,bool inheritHandles,UInt32 flags,IntPtr environment,string directory,ref StartupInfoEx startup,out ProcessInfo info);
    [DllImport("kernel32.dll", SetLastError=true)] private static extern UInt32 WaitForSingleObject(IntPtr handle,UInt32 milliseconds);
    [DllImport("kernel32.dll", SetLastError=true)] private static extern bool GetExitCodeProcess(IntPtr process,out UInt32 exitCode);
    [DllImport("kernel32.dll", SetLastError=true)] private static extern bool TerminateProcess(IntPtr process,UInt32 exitCode);
    [DllImport("kernel32.dll", SetLastError=true)] private static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32.dll", SetLastError=true)] private static extern void DeleteProcThreadAttributeList(IntPtr list);

    public static string CreateProfileSid(string name) {
      IntPtr sid;
      int hr=CreateAppContainerProfile(name,name,"JB Expert QA disposable native boundary lab",IntPtr.Zero,0,out sid);
      if(hr!=0) throw new Win32Exception(hr,"CreateAppContainerProfile failed");
      try {
        IntPtr text;
        if(!ConvertSidToStringSid(sid,out text)) throw new Win32Exception(Marshal.GetLastWin32Error(),"ConvertSidToStringSid failed");
        try { return Marshal.PtrToStringUni(text); } finally { LocalFree(text); }
      } finally { FreeSid(sid); }
    }
    public static void DeleteProfile(string name) {
      int hr=DeleteAppContainerProfile(name);
      if(hr!=0) throw new Win32Exception(hr,"DeleteAppContainerProfile failed");
    }
    public static UInt32 Launch(string application,string commandLine,string directory,string appContainerSid,string scratchPath) {
      IntPtr sid=IntPtr.Zero,list=IntPtr.Zero,capabilitiesPointer=IntPtr.Zero,environment=IntPtr.Zero;
      bool initialized=false; ProcessInfo info=new ProcessInfo();
      try {
        if(!ConvertStringSidToSid(appContainerSid,out sid)) throw new Win32Exception(Marshal.GetLastWin32Error(),"ConvertStringSidToSid failed");
        SecurityCapabilities caps=new SecurityCapabilities { AppContainerSid=sid, Capabilities=IntPtr.Zero, CapabilityCount=0, Reserved=0 };
        capabilitiesPointer=Marshal.AllocHGlobal(Marshal.SizeOf(typeof(SecurityCapabilities)));
        Marshal.StructureToPtr(caps,capabilitiesPointer,false);
        IntPtr size=IntPtr.Zero;
        InitializeProcThreadAttributeList(IntPtr.Zero,1,0,ref size);
        list=Marshal.AllocHGlobal(size);
        if(!InitializeProcThreadAttributeList(list,1,0,ref size)) throw new Win32Exception(Marshal.GetLastWin32Error(),"InitializeProcThreadAttributeList failed");
        initialized=true;
        if(!UpdateProcThreadAttribute(list,0,new IntPtr(0x00020009),capabilitiesPointer,new IntPtr(Marshal.SizeOf(typeof(SecurityCapabilities))),IntPtr.Zero,IntPtr.Zero))
          throw new Win32Exception(Marshal.GetLastWin32Error(),"UpdateProcThreadAttribute SECURITY_CAPABILITIES failed");

        var variables=new SortedDictionary<string,string>(StringComparer.OrdinalIgnoreCase);
        string root=Environment.GetEnvironmentVariable("SystemRoot");
        variables["SystemRoot"]=root;
        variables["WINDIR"]=root;
        variables["PATH"]=root+"\\System32";
        variables["TEMP"]=scratchPath;
        variables["TMP"]=scratchPath;
        variables["PSModulePath"]=root+"\\System32\\WindowsPowerShell\\v1.0\\Modules";
        var env=new StringBuilder();
        foreach(var item in variables) env.Append(item.Key).Append('=').Append(item.Value).Append('\0');
        env.Append('\0');
        environment=Marshal.StringToHGlobalUni(env.ToString());

        StartupInfoEx startup=new StartupInfoEx();
        startup.StartupInfo.cb=(UInt32)Marshal.SizeOf(typeof(StartupInfoEx));
        startup.AttributeList=list;
        if(!CreateProcess(application,new StringBuilder(commandLine),IntPtr.Zero,IntPtr.Zero,false,
          0x00080000|0x00000400|0x08000000,environment,directory,ref startup,out info))
          throw new Win32Exception(Marshal.GetLastWin32Error(),"CreateProcess AppContainer failed");
        try {
          UInt32 wait=WaitForSingleObject(info.Process,45000);
          if(wait==0x00000102) { TerminateProcess(info.Process,124); WaitForSingleObject(info.Process,5000); throw new TimeoutException("AppContainer probe exceeded its deadline"); }
          if(wait!=0) throw new Win32Exception(Marshal.GetLastWin32Error(),"AppContainer wait failed");
          UInt32 code;
          if(!GetExitCodeProcess(info.Process,out code)) throw new Win32Exception(Marshal.GetLastWin32Error(),"GetExitCodeProcess failed");
          return code;
        } finally {
          if(info.Thread!=IntPtr.Zero) CloseHandle(info.Thread);
          if(info.Process!=IntPtr.Zero) CloseHandle(info.Process);
        }
      } finally {
        if(initialized) DeleteProcThreadAttributeList(list);
        if(list!=IntPtr.Zero) Marshal.FreeHGlobal(list);
        if(capabilitiesPointer!=IntPtr.Zero) Marshal.FreeHGlobal(capabilitiesPointer);
        if(environment!=IntPtr.Zero) Marshal.FreeHGlobal(environment);
        if(sid!=IntPtr.Zero) LocalFree(sid);
      }
    }
  }
}
'@
Add-Type -TypeDefinition $nativeSource -Language CSharp

$profileName = $env:JBQA_PROFILE_NAME
$sidText = [string][JBQANative.Native]::CreateProfileSid($profileName)
try {
  if ($sidText -notmatch '^S-1-15-2(?:-\\d+)+ [System.Security.AccessControl.InheritanceFlags]::ContainerInherit -bor [System.Security.AccessControl.InheritanceFlags]::ObjectInherit
$traverseRule = [System.Security.AccessControl.FileSystemAccessRule]::new($sid,[System.Security.AccessControl.FileSystemRights]::Traverse,[System.Security.AccessControl.InheritanceFlags]::None,[System.Security.AccessControl.PropagationFlags]::None,[System.Security.AccessControl.AccessControlType]::Allow)
$readRule = [System.Security.AccessControl.FileSystemAccessRule]::new($sid,[System.Security.AccessControl.FileSystemRights]::ReadAndExecute,$inherit,[System.Security.AccessControl.PropagationFlags]::None,[System.Security.AccessControl.AccessControlType]::Allow)
$writeRule = [System.Security.AccessControl.FileSystemAccessRule]::new($sid,[System.Security.AccessControl.FileSystemRights]::Modify,$inherit,[System.Security.AccessControl.PropagationFlags]::None,[System.Security.AccessControl.AccessControlType]::Allow)
$rootAcl = Get-Acl -LiteralPath $env:JBQA_WORK_ROOT
$rootAcl.AddAccessRule($traverseRule)
Set-Acl -LiteralPath $env:JBQA_WORK_ROOT -AclObject $rootAcl
$fixtureAcl = Get-Acl -LiteralPath $env:JBQA_FIXTURE
$fixtureAcl.AddAccessRule($readRule)
Set-Acl -LiteralPath $env:JBQA_FIXTURE -AclObject $fixtureAcl
$scratchAcl = Get-Acl -LiteralPath $env:JBQA_SCRATCH
$scratchAcl.AddAccessRule($writeRule)
Set-Acl -LiteralPath $env:JBQA_SCRATCH -AclObject $scratchAcl

  $childCommand = '"' + $env:JBQA_POWERSHELL + '" -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' +
  $env:JBQA_CHILD_SCRIPT + '" -ResultPath "' + $env:JBQA_RESULT + '" -SentinelPath "' +
  $env:JBQA_SENTINEL + '" -DeniedWritePath "' + $env:JBQA_DENIED_WRITE + '" -ScratchPath "' +
  $env:JBQA_SCRATCH + '" -LoopbackPort ' + $env:JBQA_LOOPBACK_PORT
  $exitCode = [JBQANative.Native]::Launch($env:JBQA_POWERSHELL,$childCommand,$env:JBQA_FIXTURE,$sidText,$env:JBQA_SCRATCH)
  if ($exitCode -ne 0) { throw ('AppContainer child exited with code ' + $exitCode) }
  $report = Get-Content -LiteralPath $env:JBQA_RESULT -Raw | ConvertFrom-Json
  if ($report.appContainerSid -ne $sidText) { throw 'AppContainer SID did not match the created profile' }
  $report | ConvertTo-Json -Compress -Depth 6
} finally {
  [JBQANative.Native]::DeleteProfile($profileName)
}
) {
    throw ('CreateAppContainerProfile returned an invalid AppContainer SID: ' + $sidText)
  }
  $sid = [System.Security.Principal.SecurityIdentifier]::new($sidText.Trim())
  $inherit = [System.Security.AccessControl.InheritanceFlags]::ContainerInherit -bor [System.Security.AccessControl.InheritanceFlags]::ObjectInherit
$traverseRule = [System.Security.AccessControl.FileSystemAccessRule]::new($sid,[System.Security.AccessControl.FileSystemRights]::Traverse,[System.Security.AccessControl.InheritanceFlags]::None,[System.Security.AccessControl.PropagationFlags]::None,[System.Security.AccessControl.AccessControlType]::Allow)
$readRule = [System.Security.AccessControl.FileSystemAccessRule]::new($sid,[System.Security.AccessControl.FileSystemRights]::ReadAndExecute,$inherit,[System.Security.AccessControl.PropagationFlags]::None,[System.Security.AccessControl.AccessControlType]::Allow)
$writeRule = [System.Security.AccessControl.FileSystemAccessRule]::new($sid,[System.Security.AccessControl.FileSystemRights]::Modify,$inherit,[System.Security.AccessControl.PropagationFlags]::None,[System.Security.AccessControl.AccessControlType]::Allow)
$rootAcl = Get-Acl -LiteralPath $env:JBQA_WORK_ROOT
$rootAcl.AddAccessRule($traverseRule)
Set-Acl -LiteralPath $env:JBQA_WORK_ROOT -AclObject $rootAcl
$fixtureAcl = Get-Acl -LiteralPath $env:JBQA_FIXTURE
$fixtureAcl.AddAccessRule($readRule)
Set-Acl -LiteralPath $env:JBQA_FIXTURE -AclObject $fixtureAcl
$scratchAcl = Get-Acl -LiteralPath $env:JBQA_SCRATCH
$scratchAcl.AddAccessRule($writeRule)
Set-Acl -LiteralPath $env:JBQA_SCRATCH -AclObject $scratchAcl

$childCommand = '"' + $env:JBQA_POWERSHELL + '" -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' +
  $env:JBQA_CHILD_SCRIPT + '" -ResultPath "' + $env:JBQA_RESULT + '" -SentinelPath "' +
  $env:JBQA_SENTINEL + '" -DeniedWritePath "' + $env:JBQA_DENIED_WRITE + '" -ScratchPath "' +
  $env:JBQA_SCRATCH + '" -LoopbackPort ' + $env:JBQA_LOOPBACK_PORT
try {
  $exitCode = [JBQANative.Native]::Launch($env:JBQA_POWERSHELL,$childCommand,$env:JBQA_FIXTURE,$sidText,$env:JBQA_SCRATCH)
  if ($exitCode -ne 0) { throw ('AppContainer child exited with code ' + $exitCode) }
  $report = Get-Content -LiteralPath $env:JBQA_RESULT -Raw | ConvertFrom-Json
  if ($report.appContainerSid -ne $sidText) { throw 'AppContainer SID did not match the created profile' }
  $report | ConvertTo-Json -Compress -Depth 6
} finally {
  [JBQANative.Native]::DeleteProfile($profileName)
}
