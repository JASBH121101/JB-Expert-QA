$ErrorActionPreference = 'Stop'

$childWorker = @'
param([string]$ResultPath,[string]$SentinelPath,[string]$DeniedWritePath,[string]$ScratchPath,[int]$LoopbackPort)
$ErrorActionPreference = 'Stop'
$stage = 'child_start'
try {
  [IO.File]::WriteAllText($ResultPath, 'CHILD_STARTED')

  $stage = 'read_fixture'
  $fixtureContent = [IO.File]::ReadAllText(([IO.Path]::Combine($PSScriptRoot, 'fixture-marker.txt')))

  $stage = 'negative_filesystem_probes'
  $hostReadDenied = $false
  try { [void][IO.File]::ReadAllText($SentinelPath) } catch { $hostReadDenied = $true }

  $hostWriteDenied = $false
  try { [IO.File]::WriteAllText($DeniedWritePath, 'must-not-write') } catch { $hostWriteDenied = $true }

  $fixtureWriteDenied = $false
  try { [IO.File]::WriteAllText(([IO.Path]::Combine($PSScriptRoot, 'must-not-write.txt')), 'must-not-write') } catch { $fixtureWriteDenied = $true }

  $stage = 'scratch_write_probe'
  $scratchFile = [IO.Path]::Combine($ScratchPath, 'scratch-probe.txt')
  [IO.File]::WriteAllText($scratchFile, 'scratch-write-allowed')
  $scratchWriteAllowed = [IO.File]::ReadAllText($scratchFile) -eq 'scratch-write-allowed'

  $stage = 'network_probe'
  $networkDenied = $true
  $client = [System.Net.Sockets.TcpClient]::new()
  try {
    $task = $client.ConnectAsync('127.0.0.1', [int]$LoopbackPort)
    if ($task.Wait(1200) -and $client.Connected) { $networkDenied = $false }
  } catch { $networkDenied = $true } finally { $client.Dispose() }

  $environmentSecretNotInherited = [Environment]::GetEnvironmentVariable('JBQA_HOST_SECRET') -eq $null

  $fixtureReadJson = if ($fixtureContent -eq 'fixture-read-allowed') { 'true' } else { 'false' }
  $fixtureWriteDeniedJson = if ($fixtureWriteDenied) { 'true' } else { 'false' }
  $hostReadDeniedJson = if ($hostReadDenied) { 'true' } else { 'false' }
  $hostWriteDeniedJson = if ($hostWriteDenied) { 'true' } else { 'false' }
  $scratchWriteJson = if ($scratchWriteAllowed) { 'true' } else { 'false' }
  $networkDeniedJson = if ($networkDenied) { 'true' } else { 'false' }
  $environmentSecretJson = if ($environmentSecretNotInherited) { 'true' } else { 'false' }

  $stage = 'write_probe_report'
  $reportJson = '{"fixtureReadAllowed":' + $fixtureReadJson +
    ',"fixtureWriteDenied":' + $fixtureWriteDeniedJson +
    ',"hostSentinelReadDenied":' + $hostReadDeniedJson +
    ',"hostWriteDenied":' + $hostWriteDeniedJson +
    ',"scratchWriteAllowed":' + $scratchWriteJson +
    ',"hostLoopbackDenied":' + $networkDeniedJson +
    ',"hostEnvironmentSecretNotInherited":' + $environmentSecretJson + '}'
  [IO.File]::WriteAllText($ResultPath, $reportJson)
  if (-not ($fixtureContent -eq 'fixture-read-allowed' -and $fixtureWriteDenied -and $hostReadDenied -and $hostWriteDenied -and $scratchWriteAllowed -and $networkDenied -and $environmentSecretNotInherited)) { exit 77 }
  exit 0
} catch {
  $diagnostic = $_.Exception.ToString()
  try { [IO.File]::WriteAllText($ResultPath, 'CHILD_ERROR stage=' + $stage + [Environment]::NewLine + $diagnostic) } catch {}
  exit 88
}
'@
[IO.File]::WriteAllText($env:JBQA_CHILD_SCRIPT, $childWorker)

$nativeSource = @'
using System;
using System.Globalization;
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
    [DllImport("advapi32.dll", CharSet=CharSet.Unicode, EntryPoint="ConvertSidToStringSidW", SetLastError=true)] private static extern bool ConvertSidToStringSid(IntPtr sid,out IntPtr stringSid);
    [DllImport("advapi32.dll", SetLastError=true)] private static extern IntPtr FreeSid(IntPtr sid);
    [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)] private static extern bool ConvertStringSidToSid(string text,out IntPtr sid);
    [DllImport("kernel32.dll")] private static extern IntPtr LocalFree(IntPtr memory);
    [DllImport("kernel32.dll", SetLastError=true)] private static extern bool InitializeProcThreadAttributeList(IntPtr list,int count,int flags,ref IntPtr size);
    [DllImport("kernel32.dll", SetLastError=true)] private static extern bool UpdateProcThreadAttribute(IntPtr list,UInt32 flags,IntPtr attribute,IntPtr value,IntPtr size,IntPtr previous,IntPtr returned);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true, EntryPoint="CreateProcessW")]
    private static extern bool CreateProcess(string application,StringBuilder commandLine,IntPtr processAttributes,IntPtr threadAttributes,bool inheritHandles,UInt32 flags,IntPtr environment,string directory,ref StartupInfoEx startup,out ProcessInfo info);
    [DllImport("advapi32.dll", SetLastError=true)] private static extern bool OpenProcessToken(IntPtr process,UInt32 access,out IntPtr token);
    [DllImport("advapi32.dll", SetLastError=true)] private static extern bool GetTokenInformation(IntPtr token,int infoClass,IntPtr buffer,int length,out int returned);
    [DllImport("kernel32.dll", SetLastError=true)] private static extern UInt32 ResumeThread(IntPtr thread);
    private static void VerifyAppContainerProcess(IntPtr process,string expectedSid) {
      IntPtr token=IntPtr.Zero,flag=IntPtr.Zero,buffer=IntPtr.Zero,convertedSid=IntPtr.Zero;
      try {
        if(!OpenProcessToken(process,0x0008,out token)) throw new Win32Exception(Marshal.GetLastWin32Error(),"OpenProcessToken failed");
        flag=Marshal.AllocHGlobal(4);
        int returned;
        if(!GetTokenInformation(token,29,flag,4,out returned)) throw new Win32Exception(Marshal.GetLastWin32Error(),"TokenIsAppContainer query failed");
        if(Marshal.ReadInt32(flag)!=1) throw new Exception("The suspended child process is not an AppContainer");
        int requiredBytes=0;
        GetTokenInformation(token,31,IntPtr.Zero,0,out requiredBytes);
        int sizeError=Marshal.GetLastWin32Error();
        if(requiredBytes<IntPtr.Size) {
          throw new Win32Exception(sizeError,"TokenAppContainerSid size query failed; required bytes=" + requiredBytes.ToString(CultureInfo.InvariantCulture));
        }
        buffer=Marshal.AllocHGlobal(requiredBytes);
        if(!GetTokenInformation(token,31,buffer,requiredBytes,out returned)) {
          int error=Marshal.GetLastWin32Error();
          throw new Win32Exception(error,"TokenAppContainerSid query failed; buffer bytes=" + requiredBytes.ToString(CultureInfo.InvariantCulture));
        }
        IntPtr appContainerSid=Marshal.ReadIntPtr(buffer);
        if(appContainerSid==IntPtr.Zero) throw new Exception("TokenAppContainerSid returned a null SID pointer");
        if(!ConvertSidToStringSid(appContainerSid,out convertedSid)) {
          int error=Marshal.GetLastWin32Error();
          throw new Win32Exception(error,"AppContainer SID conversion failed");
        }
        string actualSid=Marshal.PtrToStringUni(convertedSid);
        if(!String.Equals(actualSid,expectedSid,StringComparison.OrdinalIgnoreCase)) throw new Exception("The suspended child AppContainer SID did not match the disposable profile");
      } finally {
        if(convertedSid!=IntPtr.Zero) LocalFree(convertedSid);
        if(buffer!=IntPtr.Zero) Marshal.FreeHGlobal(buffer);
        if(flag!=IntPtr.Zero) Marshal.FreeHGlobal(flag);
        if(token!=IntPtr.Zero) CloseHandle(token);
      }
    }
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
        string localAppData=Environment.GetEnvironmentVariable("LOCALAPPDATA");
        if(!String.IsNullOrEmpty(localAppData)) variables["LOCALAPPDATA"]=localAppData;
        var env=new StringBuilder();
        foreach(var item in variables) env.Append(item.Key).Append('=').Append(item.Value).Append('\0');
        env.Append('\0');
        environment=Marshal.StringToHGlobalUni(env.ToString());

        StartupInfoEx startup=new StartupInfoEx();
        startup.StartupInfo.cb=(UInt32)Marshal.SizeOf(typeof(StartupInfoEx));
        startup.AttributeList=list;
        if(!CreateProcess(application,new StringBuilder(commandLine),IntPtr.Zero,IntPtr.Zero,false,
          0x00080000|0x00000400|0x08000000|0x00000004,environment,directory,ref startup,out info)) {
          int error=Marshal.GetLastWin32Error();
          Win32Exception detail=new Win32Exception(error);
          throw new Exception("CreateProcess AppContainer failed (Win32 " + error.ToString(CultureInfo.InvariantCulture) + ": " + detail.Message + ")");
        }
        try {
          VerifyAppContainerProcess(info.Process,appContainerSid);
          if(ResumeThread(info.Thread)==0xFFFFFFFF) throw new Win32Exception(Marshal.GetLastWin32Error(),"ResumeThread failed after AppContainer identity verification");
          UInt32 wait=WaitForSingleObject(info.Process,45000);
          if(wait==0x00000102) { TerminateProcess(info.Process,124); WaitForSingleObject(info.Process,5000); throw new TimeoutException("AppContainer probe exceeded its deadline"); }
          if(wait!=0) throw new Win32Exception(Marshal.GetLastWin32Error(),"AppContainer wait failed");
          UInt32 code;
          if(!GetExitCodeProcess(info.Process,out code)) throw new Win32Exception(Marshal.GetLastWin32Error(),"GetExitCodeProcess failed");
          return code;
        } catch {
          if(info.Process!=IntPtr.Zero) { TerminateProcess(info.Process,124); WaitForSingleObject(info.Process,5000); }
          throw;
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
  if ($sidText -notmatch '^S-1-15-2(?:-\d+)+$') {
    throw ('CreateAppContainerProfile returned an invalid AppContainer SID: ' + $sidText)
  }
  $principal = '*' + $sidText
  $windowsRoot = $env:SystemRoot
  if ([string]::IsNullOrWhiteSpace($windowsRoot)) { $windowsRoot = $env:WINDIR }
  $icacls = Join-Path $windowsRoot 'System32\icacls.exe'
  $tempRoot = [IO.Directory]::GetParent($env:JBQA_WORK_ROOT).FullName.TrimEnd([IO.Path]::DirectorySeparatorChar)
  $grantedTraversalPaths = @($tempRoot)

  & $icacls $tempRoot /grant "$($principal):(X)" | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'icacls could not grant AppContainer traversal on the disposable temp root' }

  & $icacls $tempRoot /grant "$($principal):(OI)(CI)(X)" | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'icacls could not grant inherited AppContainer traversal within the disposable temp root' }

  & $icacls $env:JBQA_FIXTURE /grant "$($principal):(RX)" | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'icacls could not grant AppContainer read/traverse access to the fixture directory' }

  & $icacls $env:JBQA_FIXTURE /grant "$($principal):(OI)(CI)(RX)" | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'icacls could not grant inherited AppContainer read access to fixture contents' }

  & $icacls $env:JBQA_CHILD_SCRIPT /grant "$($principal):(RX)" | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'icacls could not grant AppContainer read access to the probe script' }

  & $icacls (Join-Path $env:JBQA_FIXTURE 'fixture-marker.txt') /grant "$($principal):(RX)" | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'icacls could not grant AppContainer read access to the fixture marker' }

  & $icacls $env:JBQA_SCRATCH /grant "$($principal):(OI)(CI)(M)" | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'icacls could not grant AppContainer write access to the scratch directory' }
  $childCommand = '"' + $env:JBQA_POWERSHELL + '" -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' +
    $env:JBQA_CHILD_SCRIPT + '" -ResultPath "' + $env:JBQA_RESULT + '" -SentinelPath "' +
    $env:JBQA_SENTINEL + '" -DeniedWritePath "' + $env:JBQA_DENIED_WRITE + '" -ScratchPath "' +
    $env:JBQA_SCRATCH + '" -LoopbackPort ' + $env:JBQA_LOOPBACK_PORT
  $exitCode = [JBQANative.Native]::Launch($env:JBQA_POWERSHELL,$childCommand,$env:JBQA_FIXTURE,$sidText,$env:JBQA_SCRATCH)
  if ($exitCode -ne 0) {
    $childDiagnostic = ''
    if ([IO.File]::Exists($env:JBQA_RESULT)) { $childDiagnostic = [IO.File]::ReadAllText($env:JBQA_RESULT) }
    if ($childDiagnostic.Length -gt 2000) { $childDiagnostic = $childDiagnostic.Substring(0, 2000) }
    throw ('AppContainer child exited with code ' + $exitCode + ': ' + $childDiagnostic)
  }
  $report = Get-Content -LiteralPath $env:JBQA_RESULT -Raw | ConvertFrom-Json
  $report | Add-Member -NotePropertyName identityIsolated -NotePropertyValue $true -Force
  $report | Add-Member -NotePropertyName appContainerSid -NotePropertyValue $sidText -Force
  $report | ConvertTo-Json -Compress -Depth 6
} finally {
  if ($null -ne $grantedTraversalPaths -and $null -ne $icacls -and $null -ne $principal) {
    for ($index = $grantedTraversalPaths.Count - 1; $index -ge 0; $index--) {
      $ancestorPath = $grantedTraversalPaths[$index]
      & $icacls $ancestorPath /remove:g $principal | Out-Null
      if ($LASTEXITCODE -ne 0) { Write-Warning ('Could not remove temporary AppContainer traversal ACL from ' + $ancestorPath) }
    }
  }
  [JBQANative.Native]::DeleteProfile($profileName)
}
