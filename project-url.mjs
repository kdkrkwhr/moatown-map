export function projectUrl(town,zone,root='https://moatownmap.com/'){
  const url=new URL(root);
  if(town?.id){
    url.pathname='/towns/'+encodeURIComponent(town.id)+'/'+(zone?.id?encodeURIComponent(zone.id)+'/':'');
  }else if(town?.address_raw){
    url.searchParams.set('cancellation',town.address_raw);
  }
  return url;
}

const projectPath=/^\/towns\/([\w-]+)(?:\/([\w-]+))?\/?$/;

// Only canonical public pages have a static JSON alternate.
export function briefPath({pathname,search,hash}){
  if(search || hash)return null;
  if(pathname==='/news.html' || pathname==='/qa.html')return '/briefs'+pathname.replace(/\.html$/,'.json');
  if(pathname==='/' || (projectPath.test(pathname) && pathname.endsWith('/')))return '/briefs'+pathname+'index.json';
  return null;
}

// Old map links carry the selection in the query. Published detail pages use the path.
export function projectParams(url){
  const params=new URLSearchParams(url.search);
  const match=projectPath.exec(url.pathname);
  if(match){
    params.set('town',match[1]);
    params.delete('zone');
    if(match[2])params.set('zone',match[2]);
  }
  return params;
}

export function setProjectPath(url,town,zone){
  url.pathname=projectUrl(town,zone).pathname;
  url.searchParams.delete('town');
  url.searchParams.delete('zone');
  return url;
}
