# VMK180 flow for the COSMOS kernel. SPDX-License-Identifier: Apache-2.0
#   .\hardware\board\board.ps1 hardware -PE 16    build the FPGA image (needs its kernel from hls.ps1 -Flow csynth,impl first)
#   .\hardware\board\board.ps1 software -PE 16    build the four processor programs and the boot image
#   .\hardware\board\board.ps1 load -PE 16        reset the board and load over JTAG (volatile; never writes flash)
param(
    [Parameter(Mandatory)][ValidateSet('hardware', 'software', 'load')][string]$Step,
    [ValidateSet(16, 32, 64, 256)][int]$PE = 16,         # 256 is four kernels of 64
    [ValidateRange(100, 500)][int]$MHz = $(if ($PE -eq 256) { 300 } else { 250 }),
    [ValidateRange(100, 500)][int]$KernelMHz = $(if ($PE -eq 256) { 350 } else { $MHz }),   # synthesis target; a margin helps a full device
    [ValidateRange(1, 16)][int]$Jobs = 8,
    [string]$Amd = 'C:\AMD\2026.2'
)
$ErrorActionPreference = 'Stop'
$Root = (Resolve-Path "$PSScriptRoot\..\..").Path
$Out = "$Root\build\b$PE"
$Kernels = if ($PE -gt 64) { 4 } else { 1 }
$KernelPE = $PE / $Kernels
function Invoke-Tool([string]$Exe, [string[]]$Arguments) {
    & $Exe @Arguments
    if ($LASTEXITCODE) { throw "$Exe failed ($LASTEXITCODE)" }
}
switch ($Step) {
    hardware {
        $ip = "$Root\build\hls\pe${KernelPE}_${KernelMHz}_impl\s1\impl\ip"
        if (!(Test-Path "$ip\component.xml")) { throw "Kernel IP missing. Run hardware\scripts\hls.ps1 -PE $KernelPE -MHz $KernelMHz -Flow csynth,impl" }
        if (Test-Path "$Out\p") { throw "$Out already holds a build. Move or delete it first." }
        New-Item -ItemType Directory -Force $Out | Out-Null
        $ref = "$Root\build\ug1305_vmk180.tcl"
        $url = 'https://raw.githubusercontent.com/Xilinx/Embedded-Design-Tutorials/6d0343f65861ca9c024ba723cd1f7950ec1a2c91/docs/Getting_Started/Versal-EDT/ref_files/EDT_2026.1_PACKAGE/ug1305-embedded-design-tutorial/vmk180/edt_versal.tcl'
        if (!(Test-Path $ref)) { Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $ref }
        if ((Get-FileHash $ref -Algorithm SHA256).Hash -ne '991CDDB14763B9C5019BE65EC33BFFF5616FA9C472978F2E394A8C8DACC1D55F') { throw 'AMD reference digest mismatch' }
        $fwd = { param($p) $p -replace '\\', '/' }
        Invoke-Tool "$Amd\Vivado\bin\vivado.bat" @('-mode', 'batch', '-nojournal', '-log', "$Out\vivado.log", '-source', "$PSScriptRoot\build.tcl", '-tclargs', (& $fwd $Out), (& $fwd $ip), (& $fwd $ref), "$Jobs", "$Kernels", "$MHz")
    }
    software { Invoke-Tool python @("$PSScriptRoot\software.py", "$PE", "$MHz", $Amd) }
    load { Invoke-Tool "$Amd\Vitis\bin\xsdb.bat" @('-no-ini', "$PSScriptRoot\load.tcl", "$Out\cosmos.pdi") }
}
