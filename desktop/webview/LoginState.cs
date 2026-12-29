using System;
using System.Threading.Tasks;
using Microsoft.Web.WebView2.Core;

internal static class LoginState
{
    // Only the application's own WebView2 profile. No cookie value is accessed,
    // copied to Electron or returned to JavaScript. Presence isn't server verification.
    internal static async Task<bool> Local(CoreWebView2 browser)
    {
        var markers = await browser.CookieManager.GetCookiesAsync("https://www.douyin.com/");
        foreach (var marker in markers)
        {
            if (marker.Name == "sessionid" || marker.Name == "sessionid_ss") return true;
        }
        return false;
    }
}
